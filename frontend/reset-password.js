const apiBaseUrl = window.RUDZANI_API_BASE_URL || "";
const resetTokenKey = "rudzani.password-reset.token";
const statusMessage = document.querySelector("#reset-status");
const resetForm = document.querySelector("#reset-password-form");
const signInLink = document.querySelector("#return-to-sign-in");
const resetTokenFromUrl = window.location.hash.slice(1);

if (resetTokenFromUrl && /^[a-f0-9]{64}$/.test(resetTokenFromUrl)) {
  sessionStorage.setItem(resetTokenKey, resetTokenFromUrl);
}
window.history.replaceState(null, "", window.location.pathname);

function setStatus(message, kind = "info") {
  statusMessage.textContent = message;
  statusMessage.dataset.kind = kind;
  statusMessage.hidden = !message;
}

if (sessionStorage.getItem(resetTokenKey)) {
  resetForm.hidden = false;
} else {
  setStatus("This reset link is invalid or has expired. Request a new one from the student sign-in page.", "error");
}

resetForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(resetForm);
  const newPassword = formData.get("newPassword");
  if (newPassword !== formData.get("confirmPassword")) {
    setStatus("The passwords do not match.", "error");
    return;
  }

  const button = resetForm.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Resetting...";
  setStatus("Updating your password...");
  try {
    let response;
    try {
      response = await fetch(`${apiBaseUrl}/api/auth/password-reset/confirm`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          token: sessionStorage.getItem(resetTokenKey),
          newPassword
        })
      });
    } catch {
      throw new Error("Could not reach the API. Please try again later.");
    }

    const result = response.headers.get("content-type")?.includes("application/json")
      ? await response.json()
      : null;
    if (!response.ok) {
      throw new Error(result?.error || `Password reset failed (${response.status}).`);
    }

    sessionStorage.removeItem(resetTokenKey);
    resetForm.hidden = true;
    signInLink.hidden = false;
    setStatus(result.message || "Your password was reset. Sign in with your new password.", "success");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    if (!resetForm.hidden) {
      button.disabled = false;
      button.textContent = "Reset password";
    }
  }
});
