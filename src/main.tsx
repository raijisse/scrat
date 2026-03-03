import React from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { setInvokeImpl } from "./invoke-adapter";
import App from "./App";
import "./styles.css";

setInvokeImpl(invoke);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
