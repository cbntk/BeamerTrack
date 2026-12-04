import "./style.css";

if (new URLSearchParams(location.search).get("view") === "audience") {
  document.documentElement.classList.add("audience");
  void import("./audience");
} else if (new URLSearchParams(location.search).get("view") === "monitor") {
  void import("./time-monitor");
} else {
  void import("./presenter");
}
