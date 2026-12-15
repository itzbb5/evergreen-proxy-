import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { bootstrap } from "@mercuryworkshop/proxy-bootstrap";

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "scramjet-public");
const { routeRequest, routeUpgrade } = await bootstrap();
const app = express();
app.disable("x-powered-by");

app.get("/health", (_req, res) => res.status(200).send("ok"));
app.use((req, res, next) => {
  if (routeRequest(req, res)) return;
  next();
});
app.use(express.static(publicDir, {
  setHeaders(res, filePath) {
    if (filePath.endsWith("sw.js")) res.set("Cache-Control", "no-cache");
  },
}));

const server = http.createServer(app);
server.on("upgrade", (req, socket, head) => {
  if (!routeUpgrade(req, socket, head)) socket.destroy();
});

const port = Number(process.env.PORT) || 3100;
server.listen(port, "0.0.0.0", () => {
  console.log(`Scramjet service listening on port ${port}`);
});
