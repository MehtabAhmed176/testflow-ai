import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import IntakeAccess from "./IntakeAccess";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <IntakeAccess />
  </StrictMode>,
);
