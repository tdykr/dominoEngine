import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Offline } from "./features/Offline";
import "./studio.css";

const root = document.getElementById("root");
if (!root) throw new Error("App root is missing.");
const offline = new URLSearchParams(location.search).has("render");
createRoot(root).render(offline ? <Offline /> : <App />);
