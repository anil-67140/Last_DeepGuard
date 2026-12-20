import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Provider } from "react-redux";
import { Toaster } from "react-hot-toast";
import App from "./App";
import AppErrorBoundary from "./components/AppErrorBoundary";
import { store } from "./store";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Provider store={store}>
      <BrowserRouter>
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
        <Toaster
          position="top-right"
          toastOptions={{
            style: {
              background: "rgba(22,28,41,0.96)",
              color: "#eceff6",
              border: "1px solid #252d3d",
              borderRadius: "14px",
              fontSize: "13px",
              padding: "10px 14px",
              boxShadow: "0 18px 40px -12px rgba(0,0,0,.6)",
              backdropFilter: "blur(10px)",
            },
            success: { iconTheme: { primary: "#22c55e", secondary: "#fff" } },
            error: { iconTheme: { primary: "#ef4444", secondary: "#fff" } },
          }}
        />
      </BrowserRouter>
    </Provider>
  </React.StrictMode>,
);
