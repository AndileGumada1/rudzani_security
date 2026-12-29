const tokenKey = "rudzani.student.token";
const apiBaseUrl = window.RUDZANI_API_BASE_URL || "";
const statusMessage = document.querySelector("#portal-status");
const authPanel = document.querySelector("#auth-panel");
const profilePanel = document.querySelector("#profile-panel");
const loginForm = document.querySelector("#login-form");
const registerForm = document.querySelector("#register-form");
const profileForm = document.querySelector("#profile-form");
const passwordResetRequestForm = document.querySelector("#password-reset-request-form");
const certificateList = document.querySelector("#certificate-list");

function setStatus(message, kind = "info") {
  statusMessage.textContent = message;
  statusMessage.dataset.kind = kind;
  statusMessage.hidden = !message;
}

function responseErrorMessage(response, result) {
  if (typeof result?.error === "string" && result.error) {
    return result.error;
  }
  if (response.status === 401) {
    return "Your session has expired or your email and password are incorrect. Please sign in again.";
  }
  if (response.status === 403) {
    return "This request is not allowed. Check the API origin and your account permissions.";
  }
  if (response.status === 404) {
    return "The requested item was not found.";
  }
  if (response.status === 413) {
    return "The uploaded file or request is too large.";
  }
  if (response.status === 415) {
    return "Only valid PDF certificates can be uploaded.";
  }
  if (response.status === 429) {
    return "Too many requests. Please wait a few minutes and try again.";
  }
  if (response.status >= 500) {
    return "The server could not complete the request. Please try again later.";
  }
  return `Request failed (${response.status}).`;
}

async function readJsonResponse(response) {
  if (!response.headers.get("content-type")?.includes("application/json")) {
    return null;
  }
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function showAuth() {
  authPanel.hidden = false;
  profilePanel.hidden = true;
}

function showProfile(student) {
  authPanel.hidden = true;
  profilePanel.hidden = false;
  document.querySelector("#profile-name").textContent = student.fullName;
  document.querySelector("#profile-email").textContent = student.email;
  profileForm.elements.fullName.value = student.fullName;
  profileForm.elements.phone.value = student.phone || "";
  profileForm.elements.course.value = student.course || "";
}

async function requestJson(url, options = {}) {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  const token = sessionStorage.getItem(tokenKey);
  if (token) {
    // sessionStorage keeps the token scoped to this browser tab rather than persisting it across sessions.
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (options.body) {
    headers.set("Content-Type", "application/json");
  }

  let response;
  try {
    response = await fetch(`${apiBaseUrl}${url}`, { ...options, headers });
  } catch {
    throw new Error("Could not reach the API. Check that the backend is running and its origin is allowed.");
  }

  const result = await readJsonResponse(response);
  if (!response.ok) {
    if (response.status === 401 && token) {
      sessionStorage.removeItem(tokenKey);
      showAuth();
    }
    throw new Error(responseErrorMessage(response, result));
  }
  if (response.headers.get("content-type")?.includes("application/json") && result === null) {
    throw new Error("The server returned an unreadable response. Please try again.");
  }
  return result;
}

function setFormBusy(form, busy) {
  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = busy;
  submitButton.textContent = busy ? "Please wait..." : submitButton.dataset.label;
}

for (const form of [loginForm, registerForm, profileForm, passwordResetRequestForm]) {
  form.querySelector('button[type="submit"]').dataset.label =
    form.querySelector('button[type="submit"]').textContent;
}

async function loadCertificates() {
  const result = await requestJson("/api/students/me/certificates");
  certificateList.replaceChildren();

  if (result.certificates.length === 0) {
    const emptyItem = document.createElement("li");
    emptyItem.className = "certificate-empty";
    emptyItem.textContent = "No certificates are available yet.";
    certificateList.append(emptyItem);
    return;
  }

  for (const certificate of result.certificates) {
    const item = document.createElement("li");
    const details = document.createElement("div");
    const name = document.createElement("strong");
    const date = document.createElement("small");
    const downloadButton = document.createElement("button");

    name.textContent = certificate.fileName;
    date.textContent = `Uploaded ${new Date(certificate.uploadedAt).toLocaleDateString("en-ZA")}`;
    downloadButton.className = "button button-dark";
    downloadButton.type = "button";
    downloadButton.textContent = "Download";
    downloadButton.addEventListener("click", () => downloadCertificate(certificate));

    details.append(name, date);
    item.append(details, downloadButton);
    certificateList.append(item);
  }
}

async function downloadCertificate(certificate) {
  setStatus(`Preparing ${certificate.fileName}...`);
  try {
    const token = sessionStorage.getItem(tokenKey);
    let response;
    try {
      response = await fetch(
        `${apiBaseUrl}/api/students/me/certificates/${encodeURIComponent(certificate.id)}/download`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
    } catch {
      throw new Error("Could not reach the API. Check that the backend is running and its origin is allowed.");
    }
    if (!response.ok) {
      const result = await readJsonResponse(response);
      if (response.status === 401) {
        sessionStorage.removeItem(tokenKey);
        showAuth();
      }
      throw new Error(responseErrorMessage(response, result));
    }

    const objectUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = certificate.fileName;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    setStatus("Your certificate download has started.", "success");
  } catch (error) {
    setStatus(error.message, "error");
  }
}

async function openProfile() {
  setStatus("Loading your profile...");
  const result = await requestJson("/api/students/me");
  showProfile(result.student);
  await loadCertificates();
  setStatus("");
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setFormBusy(loginForm, true);
  setStatus("Signing in...");

  try {
    const formData = new FormData(loginForm);
    const result = await requestJson("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: formData.get("email"),
        password: formData.get("password")
      })
    });
    sessionStorage.setItem(tokenKey, result.token);
    loginForm.reset();
    await openProfile();
    setStatus("You are signed in.", "success");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setFormBusy(loginForm, false);
  }
});

registerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setFormBusy(registerForm, true);
  setStatus("Creating your account...");

  try {
    const formData = new FormData(registerForm);
    const result = await requestJson("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        fullName: formData.get("fullName"),
        email: formData.get("email"),
        password: formData.get("password"),
        phone: formData.get("phone"),
        course: formData.get("course")
      })
    });
    sessionStorage.setItem(tokenKey, result.token);
    registerForm.reset();
    await openProfile();
    setStatus("Your account is ready.", "success");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setFormBusy(registerForm, false);
  }
});

passwordResetRequestForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setFormBusy(passwordResetRequestForm, true);
  setStatus("Requesting a password reset...");
  try {
    const formData = new FormData(passwordResetRequestForm);
    const result = await requestJson("/api/auth/password-reset/request", {
      method: "POST",
      body: JSON.stringify({ email: formData.get("email") })
    });
    setStatus(result.message, "success");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setFormBusy(passwordResetRequestForm, false);
  }
});

profileForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setFormBusy(profileForm, true);
  setStatus("Saving your profile...");

  try {
    const formData = new FormData(profileForm);
    const result = await requestJson("/api/students/me", {
      method: "PATCH",
      body: JSON.stringify({
        fullName: formData.get("fullName"),
        phone: formData.get("phone"),
        course: formData.get("course")
      })
    });
    showProfile(result.student);
    setStatus("Your profile has been updated.", "success");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setFormBusy(profileForm, false);
  }
});

document.querySelector("#sign-out").addEventListener("click", () => {
  sessionStorage.removeItem(tokenKey);
  profileForm.reset();
  certificateList.replaceChildren();
  showAuth();
  setStatus("You have signed out.", "success");
});

if (sessionStorage.getItem(tokenKey)) {
  openProfile().catch((error) => setStatus(error.message, "error"));
} else {
  showAuth();
}
