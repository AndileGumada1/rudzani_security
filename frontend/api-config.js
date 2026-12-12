const liveServerPort = "5500";
const renderApiBaseUrl = "https://rudzani-security-api.onrender.com";
// Live Server hosts only the static page; route its API requests to the Express server.
if (window.location.port === liveServerPort) {
  window.RUDZANI_API_BASE_URL = `${window.location.protocol}//${window.location.hostname}:3000`;
} else if (
  window.location.hostname === "rudzanisecurity-frontend.vercel.app" ||
  window.location.hostname === "rudzanisecurity.co.za" ||
  window.location.hostname === "www.rudzanisecurity.co.za"
) {
  window.RUDZANI_API_BASE_URL = renderApiBaseUrl;
} else {
  window.RUDZANI_API_BASE_URL = "";
}
