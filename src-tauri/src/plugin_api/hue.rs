use super::{read_hue_json, HUE_API_TIMEOUT_MS, HUE_PAIR_TIMEOUT_MS};
use serde_json::{json, Value};
use std::{
    error::Error as _,
    sync::{Arc, LazyLock, Mutex, OnceLock},
    time::Duration,
};
use ureq::rustls::{
    self,
    client::{
        danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
        verify_server_cert_signed_by_trust_anchor,
    },
    crypto::{self, WebPkiSupportedAlgorithms},
    pki_types::{pem::PemObject, CertificateDer, ServerName, UnixTime},
    server::ParsedCertificate,
    CertificateError, ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme,
};
use x509_cert::der::{oid::db::rfc4519::COMMON_NAME, Decode};

// Philips Hue "Using HTTPS" https://developers.meethue.com/application-guides/using-https/
// root-bridge and Hue Root CA 01 are private to Hue. Never add them to the
// trust store used for cloud discovery, updates or general plugin traffic.
static HUE_ROOTS: LazyLock<RootCertStore> = LazyLock::new(|| {
    let mut roots = RootCertStore::empty();
    for cert in CertificateDer::pem_slice_iter(include_bytes!("hue_roots.pem")) {
        roots
            .add(cert.expect("embedded Hue CA PEM"))
            .expect("embedded Hue CA certificate");
    }
    roots
});

// Hue identifies a bridge by its 16-digit hexadecimal CN, not its DHCP address.
// Always authenticate the chain before reading the name. On first pairing the
// physical button authorizes the bridge whose ID we save with the returned key.
#[derive(Debug)]
struct BridgeVerifier {
    roots: RootCertStore,
    algorithms: WebPkiSupportedAlgorithms,
    id: Arc<OnceLock<String>>,
}

impl ServerCertVerifier for BridgeVerifier {
    fn verify_server_cert(
        &self,
        leaf: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        verify_server_cert_signed_by_trust_anchor(
            &ParsedCertificate::try_from(leaf)?,
            &self.roots,
            intermediates,
            now,
            self.algorithms.all,
        )?;
        let cert = x509_cert::Certificate::from_der(leaf.as_ref())
            .map_err(|_| CertificateError::BadEncoding)?;
        let mut names = cert
            .tbs_certificate
            .subject
            .0
            .iter()
            .flat_map(|rdn| rdn.0.iter())
            .filter(|attr| attr.oid == COMMON_NAME);
        let id = names
            .next()
            .and_then(|cn| std::str::from_utf8(cn.value.value()).ok())
            .filter(|id| id.len() == 16 && id.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or(CertificateError::NotValidForName)?;
        if names.next().is_some()
            || !self
                .id
                .get_or_init(|| id.to_ascii_uppercase())
                .eq_ignore_ascii_case(id)
        {
            return Err(CertificateError::NotValidForName.into());
        }
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        crypto::verify_tls12_signature(message, cert, signature, &self.algorithms)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        crypto::verify_tls13_signature(message, cert, signature, &self.algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.algorithms.supported_schemes()
    }
}

#[derive(Clone)]
pub(super) struct Bridge {
    base: String,
    agent: ureq::Agent,
    id: Arc<OnceLock<String>>,
}

impl Bridge {
    pub(super) fn new(addr: &str, expected_id: Option<&str>) -> Self {
        // Only an explicitly entered :80 opts into legacy HTTP. Never retry a
        // failed TLS request in cleartext, or downgrade a paired HTTPS bridge.
        if addr.ends_with(":80") && expected_id.is_none() {
            return Self {
                base: format!("http://{addr}/api"),
                agent: ureq::AgentBuilder::new().redirects(0).build(),
                id: Arc::default(),
            };
        }
        let roots = HUE_ROOTS.clone();
        #[cfg(feature = "e2e")]
        let roots = {
            let mut roots = roots;
            if addr.starts_with("127.0.0.1:") && crate::perf_audit::synthetic_targets_enabled() {
                if let Ok(pem) = std::env::var("MIDIMASTER_E2E_HUE_CA") {
                    if let Ok(cert) = CertificateDer::from_pem_slice(pem.as_bytes()) {
                        roots.add(cert).expect("E2E Hue CA");
                    }
                }
            }
            roots
        };
        let id = Arc::new(OnceLock::new());
        if let Some(expected) = expected_id {
            let _ = id.set(expected.to_owned());
        }
        let provider = crypto::ring::default_provider();
        let verifier = BridgeVerifier {
            roots,
            algorithms: provider.signature_verification_algorithms,
            id: id.clone(),
        };
        let config = ClientConfig::builder_with_provider(provider.into())
            .with_safe_default_protocol_versions()
            .expect("ring supports the default TLS versions")
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(verifier))
            .with_no_client_auth();
        Self {
            base: format!("https://{addr}/api"),
            agent: ureq::AgentBuilder::new()
                .redirects(0)
                .tls_config(Arc::new(config))
                .build(),
            id,
        }
    }

    // Reuse TLS connections for continuous MIDI writes. Keep just the active
    // bridge, and never hold the cache lock during network I/O.
    pub(super) fn for_api(addr: &str, expected_id: Option<&str>) -> Self {
        static ACTIVE: Mutex<Option<Bridge>> = Mutex::new(None);
        let Some(id) = expected_id else {
            return Self::new(addr, None);
        };
        let mut active = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(bridge) = active.as_ref() {
            if bridge.base == format!("https://{addr}/api")
                && bridge.id.get().is_some_and(|v| v == id)
            {
                return bridge.clone();
            }
        }
        let bridge = Self::new(addr, Some(id));
        *active = Some(bridge.clone());
        bridge
    }

    pub(super) fn probe(&self) -> Result<bool, String> {
        let config = self.request("GET", "/config", None, 1500)?;
        let reported = config
            .get("bridgeid")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        if let Some(id) = self.id.get() {
            return Ok(id.eq_ignore_ascii_case(reported));
        }
        Ok(!reported.is_empty()
            || config
                .get("name")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.trim().is_empty()))
    }

    pub(super) fn pair(&self, device: &str) -> Result<Value, String> {
        let mut result = self.request(
            "POST",
            "",
            Some(json!({ "devicetype": device })),
            HUE_PAIR_TIMEOUT_MS,
        )?;
        if let (Some(id), Some(items)) = (self.id.get(), result.as_array_mut()) {
            for item in items {
                if let Some(success) = item.get_mut("success").and_then(Value::as_object_mut) {
                    success.insert("bridgeid".into(), Value::String(id.clone()));
                }
            }
        }
        Ok(result)
    }

    pub(super) fn api(&self, user: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
        let method = if body.is_some() { "PUT" } else { "GET" };
        self.request(method, &format!("/{user}{path}"), body, HUE_API_TIMEOUT_MS)
    }

    fn request(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
        timeout_ms: u64,
    ) -> Result<Value, String> {
        let req = self
            .agent
            .request(method, &format!("{}{path}", self.base))
            .timeout(Duration::from_millis(timeout_ms));
        let response = match body {
            Some(json) => req.send_json(json),
            None => req.call(),
        };
        // ureq's error display includes the whole URL, including the Hue app key.
        match response {
            Ok(resp) if (200..300).contains(&resp.status()) => read_hue_json(resp),
            Ok(resp) | Err(ureq::Error::Status(_, resp)) => {
                Err(format!("Hue Bridge returned HTTP {}", resp.status()))
            }
            Err(ureq::Error::Transport(err)) => {
                let tls = err
                    .source()
                    .and_then(|e| e.downcast_ref::<std::io::Error>())
                    .and_then(std::io::Error::get_ref)
                    .and_then(|e| e.downcast_ref::<rustls::Error>());
                match tls {
                    Some(e) => Err(format!("Hue Bridge TLS error: {e}")),
                    None => Err(format!("Cannot reach Hue Bridge ({})", err.kind())),
                }
            }
        }
    }
}
