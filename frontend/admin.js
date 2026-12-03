const adminTokenKey = "rudzani.admin.token";
const apiBaseUrl = window.RUDZANI_API_BASE_URL || "";
const loginPanel = document.querySelector("#admin-login-panel");
const dashboard = document.querySelector("#admin-dashboard");
const loginForm = document.querySelector("#admin-login-form");
const statusMessage = document.querySelector("#admin-status");
const studentList = document.querySelector("#admin-student-list");
const studentCount = document.querySelector("#student-count");
const loginButton = loginForm.querySelector('button[type="submit"]');
loginButton.dataset.label = loginButton.textContent;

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
    return "Your admin session expired or the email and password are incorrect. Please sign in again.";
  }
  if (response.status === 403) {
    return "This request is not allowed. Check the API origin and your admin permissions.";
  }
  if (response.status === 404) {
    return "The requested endpoint or student was not found.";
  }
  if (response.status === 413) {
    return "The certificate is too large. Upload a PDF no larger than 10 MB.";
  }
  if (response.status === 415) {
    return "Choose a valid PDF certificate.";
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

function showLogin() {
  loginPanel.hidden = false;
  dashboard.hidden = true;
}

async function requestJson(url, options = {}) {
  const { token: requestedToken, ...requestOptions } = options;
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  const token = requestedToken === undefined
    ? sessionStorage.getItem(adminTokenKey)
    : requestedToken;
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (options.body && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  // Leave multipart Content-Type unset so fetch can add the boundary required by FormData.

  let response;
  try {
    response = await fetch(`${apiBaseUrl}${url}`, { ...requestOptions, headers });
  } catch {
    throw new Error("Could not reach the API. Check that the backend is running and its origin is allowed.");
  }

  const result = await readJsonResponse(response);
  if (!response.ok) {
    if (response.status === 401 && token) {
      sessionStorage.removeItem(adminTokenKey);
      showLogin();
    }
    throw new Error(responseErrorMessage(response, result));
  }
  if (response.headers.get("content-type")?.includes("application/json") && result === null) {
    throw new Error("The server returned an unreadable response. Please try again.");
  }
  return result;
}

function createStudentCard(student) {
  const card = document.createElement("article");
  card.className = "admin-student-card";

  const header = document.createElement("div");
  header.className = "admin-student-header";
  const name = document.createElement("h3");
  name.textContent = student.fullName;
  const certificateCount = document.createElement("span");
  certificateCount.className = "admin-certificate-count";
  certificateCount.textContent = `${student.certificateCount} certificate${student.certificateCount === 1 ? "" : "s"}`;
  header.append(name, certificateCount);

  const details = document.createElement("dl");
  for (const [label, value] of [
    ["Email", student.email],
    ["Phone", student.phone || "Not provided"],
    ["Course", student.course || "Not selected"],
    ["Registered", new Date(student.createdAt).toLocaleDateString("en-ZA")]
  ]) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = label;
    description.textContent = value;
    row.append(term, description);
    details.append(row);
  }

  const uploadForm = document.createElement("form");
  uploadForm.className = "admin-upload-form";
  const fileLabel = document.createElement("label");
  fileLabel.textContent = "Upload certificate (PDF)";
  const fileInput = document.createElement("input");
  fileInput.name = "certificate";
  fileInput.type = "file";
  fileInput.accept = "application/pdf,.pdf";
  fileInput.required = true;
  const uploadButton = document.createElement("button");
  uploadButton.className = "button button-gold";
  uploadButton.type = "submit";
  uploadButton.textContent = "Upload";
  const uploadStatus = document.createElement("p");
  uploadStatus.className = "admin-upload-status";
  uploadStatus.setAttribute("role", "status");
  fileLabel.append(fileInput);
  uploadForm.append(fileLabel, uploadButton, uploadStatus);
  uploadForm.addEventListener("submit", (event) => {
    event.preventDefault();
    uploadCertificate(student, uploadForm, uploadButton, uploadStatus);
  });

  card.append(header, details, uploadForm);
  return card;
}

async function loadStudents() {
  setStatus("Loading students...");
  const result = await requestJson("/api/admin/students");
  studentList.replaceChildren();
  studentCount.textContent = `${result.students.length} student${result.students.length === 1 ? "" : "s"}`;

  if (result.students.length === 0) {
    const emptyState = document.createElement("p");
    emptyState.className = "admin-empty-state";
    emptyState.textContent = "No student accounts have been registered yet.";
    studentList.append(emptyState);
  } else {
    for (const student of result.students) {
      studentList.append(createStudentCard(student));
    }
  }

  loginPanel.hidden = true;
  dashboard.hidden = false;
  setStatus("");
}

async function uploadCertificate(student, form, button, status) {
  const file = form.elements.certificate.files[0];
  if (!file) {
    status.textContent = "Choose a PDF file first.";
    return;
  }

  const formData = new FormData();
  formData.append("certificate", file);
  button.disabled = true;
  button.textContent = "Uploading...";
  status.textContent = "";

  try {
    await requestJson(`/api/admin/students/${encodeURIComponent(student.id)}/certificates`, {
      method: "POST",
      body: formData
    });
    setStatus(`Certificate uploaded for ${student.fullName}.`, "success");
    await loadStudents();
  } catch (error) {
    if (!sessionStorage.getItem(adminTokenKey)) {
      setStatus(error.message, "error");
    } else {
      status.textContent = error.message;
    }
  } finally {
    button.disabled = false;
    button.textContent = "Upload";
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginButton.disabled = true;
  loginButton.textContent = "Please wait...";
  setStatus("Signing in...");

  try {
    const formData = new FormData(loginForm);
    const result = await requestJson("/api/admin/auth/login", {
      method: "POST",
      token: null,
      body: JSON.stringify({
        email: formData.get("email"),
        password: formData.get("password")
      })
    });
    sessionStorage.setItem(adminTokenKey, result.token);
    loginForm.reset();
    await loadStudents();
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    loginButton.disabled = false;
    loginButton.textContent = loginButton.dataset.label;
  }
});

document.querySelector("#refresh-students").addEventListener("click", () => {
  loadStudents().catch((error) => setStatus(error.message, "error"));
});

document.querySelector("#admin-sign-out").addEventListener("click", () => {
  sessionStorage.removeItem(adminTokenKey);
  showLogin();
  setStatus("You have signed out.", "success");
});

if (sessionStorage.getItem(adminTokenKey)) {
  loadStudents().catch((error) => setStatus(error.message, "error"));
} else {
  showLogin();
}
