const liveServerPort = "5500";
// Live Server hosts only the static page; route its API requests to the Express server.
window.RUDZANI_API_BASE_URL = window.location.port === liveServerPort
  ? `${window.location.protocol}//${window.location.hostname}:3000`
  : "";
