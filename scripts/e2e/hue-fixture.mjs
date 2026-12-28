import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Model the Bridge Pro chain (root -> intermediate -> ID-only leaf) without
// installing any trust anchors or keeping a private key in the repository.
export async function hueFixture() {
  const bridgeId = "C42996FFFE123456";
  const cwd = await mkdtemp(join(tmpdir(), "midimaster-hue-"));
  const gitSsl = join(process.env.ProgramFiles, "Git/usr/bin/openssl.exe");
  const openssl = (...args) =>
    execFileSync(existsSync(gitSsl) ? gitSsl : "openssl", args, {
      cwd,
      windowsHide: true,
      stdio: "pipe",
    });
  const read = (file) => readFile(join(cwd, file), "utf8");
  try {
    for (const name of ["root", "issuer", "bridge"]) {
      const cn = name === "bridge" ? bridgeId.toLowerCase() : name;
      openssl(
        "req",
        "-new",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:P-256",
        "-nodes",
        "-keyout",
        name + ".key",
        "-subj",
        "/CN=" + cn,
        "-out",
        name + ".csr",
      );
      const ca = name === "bridge" ? "issuer" : "root";
      const signer =
        name === "root"
          ? ["-signkey", "root.key"]
          : ["-CA", ca + ".pem", "-CAkey", ca + ".key", "-CAcreateserial"];
      await writeFile(
        join(cwd, "extensions"),
        name === "bridge"
          ? "basicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n"
          : "basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n",
      );
      openssl(
        "x509",
        "-req",
        "-in",
        name + ".csr",
        ...signer,
        "-extfile",
        "extensions",
        "-days",
        "1",
        "-out",
        name + ".pem",
      );
    }
    return {
      bridgeId,
      hueCa: await read("root.pem"),
      tls: {
        cert: (await read("bridge.pem")) + (await read("issuer.pem")),
        key: await read("bridge.key"),
      },
    };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
