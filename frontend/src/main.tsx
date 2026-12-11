import "./shims/globals";
import "@fontsource-variable/dm-sans";
import "./styles.css";

import { createRoot } from "react-dom/client";

import { App } from "./app";
import { AppProvider } from "./lib/app";

createRoot(document.getElementById("root")!).render(
  <AppProvider>
    <App />
  </AppProvider>,
);
