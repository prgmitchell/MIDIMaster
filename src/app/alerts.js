export function createAlertsController({
  alertOverlay,
  alertTitle,
  alertMessage,
  alertClose,
  alertSecondary,
  alertCancel,
  alertOk,
}) {
  let pendingChoiceResolve = null;
  let activeOverlayClass = "";
  let activePanelClass = "";

  const alertPanel = alertOverlay?.querySelector?.(".alert-panel-content") || null;

  function setAlertClasses({ overlayClass = "", panelClass = "" } = {}) {
    if (activeOverlayClass && alertOverlay) {
      alertOverlay.classList.remove(activeOverlayClass);
    }
    if (activePanelClass && alertPanel) {
      alertPanel.classList.remove(activePanelClass);
    }
    activeOverlayClass = overlayClass || "";
    activePanelClass = panelClass || "";
    if (activeOverlayClass && alertOverlay) {
      alertOverlay.classList.add(activeOverlayClass);
    }
    if (activePanelClass && alertPanel) {
      alertPanel.classList.add(activePanelClass);
    }
  }

  function resolveChoice(value) {
    if (!pendingChoiceResolve) return;
    const resolve = pendingChoiceResolve;
    pendingChoiceResolve = null;
    resolve(value);
  }

  function setButtonConfig(button, config = null) {
    if (!button) return;
    if (!config) {
      button.classList.add("hidden");
      button.classList.remove("primary-button", "secondary-button", "danger-button", "secondary");
      delete button.dataset.choiceId;
      return;
    }
    button.textContent = config.label || "";
    button.dataset.choiceId = config.id || "";
    button.classList.remove("hidden");
    const isPrimary = config.variant === "primary";
    const isDanger = config.variant === "danger";
    button.classList.toggle("secondary", !isPrimary);
    button.classList.toggle("secondary-button", !isPrimary && !isDanger);
    button.classList.toggle("primary-button", isPrimary);
    button.classList.toggle("danger-button", isDanger);
  }

  function setActions(ok, cancel = null, secondary = null) {
    if (!alertOk) return;
    setButtonConfig(alertSecondary, secondary);
    setButtonConfig(alertCancel, cancel);
    setButtonConfig(alertOk, ok);
  }

  const okButton = { label: "OK", variant: "primary" };

  function open({ title, message, overlayClass, panelClass }, buttons, previousChoice = "close") {
    resolveChoice(previousChoice);
    if (alertTitle) alertTitle.textContent = title;
    setAlertClasses({ overlayClass, panelClass });
    setActions(...buttons);
    alertMessage.textContent = message;
    alertOverlay.classList.remove("hidden");
  }

  function showAlert(message, title = "Alert") {
    if (alertOverlay && alertMessage) open({ title, message }, [okButton]);
  }

  function showConfirm({ title = "Confirm", message = "", ...config } = {}) {
    if (!alertOverlay || !alertMessage) return Promise.resolve(false);
    open(
      { ...config, title, message },
      [
        { id: "confirm", label: config.confirmLabel || "Confirm", variant: config.confirmVariant || "primary" },
        { id: "cancel", label: config.cancelLabel || "Cancel", variant: "secondary" },
      ],
      "cancel",
    );
    return new Promise((resolve) => {
      pendingChoiceResolve = (choice) => resolve(choice === "confirm");
    });
  }

  function showChoices({ title = "Choose", message = "", options, ...classes } = {}) {
    const choices = Array.isArray(options)
      ? options.filter((option) => option && typeof option.id === "string")
      : [];
    if (!alertOverlay || !alertMessage || choices.length < 2 || choices.length > 3) {
      return Promise.resolve("close");
    }
    const [secondary, middle] = choices;
    open({ ...classes, title, message }, [choices.at(-1), choices.length === 3 ? middle : null, secondary]);
    return new Promise((resolve) => {
      pendingChoiceResolve = resolve;
    });
  }

  function dismiss(choice) {
    resolveChoice(choice);
    alertOverlay?.classList.add("hidden");
    setAlertClasses();
    setActions(okButton);
  }

  const closeAlert = () => dismiss("close");

  function bindUi() {
    alertClose?.addEventListener("click", closeAlert);
    for (const button of [alertOk, alertSecondary, alertCancel]) {
      button?.addEventListener("click", () => {
        dismiss(button.dataset.choiceId || "close");
      });
    }
    alertOverlay?.addEventListener("click", (event) => {
      if (event.target === alertOverlay) closeAlert();
    });
  }

  return {
    showAlert,
    showConfirm,
    showChoices,
    closeAlert,
    bindUi,
  };
}
