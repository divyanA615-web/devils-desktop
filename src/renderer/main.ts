// Renderer entry point
import "./styles/index.css";
import { bootstrap } from "./app";
import { errorMessage, setStatus, toast } from "./core";

void bootstrap().catch((err) => {
  console.error("Devil's Desktop renderer failed to start", err);
  setStatus("Startup failed", "danger");
  toast(`Startup failed: ${errorMessage(err)}`, "error");
});
