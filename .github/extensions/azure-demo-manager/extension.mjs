import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createCanvas, joinSession } from "@microsoft/copilot-sdk/extension";
import { Manager } from "./manager.mjs";

const manager = new Manager(fileURLToPath(new URL("../../../", import.meta.url)));
const servers = new Map();
const assets = new Map([
    ["", ["index.html", "text/html; charset=utf-8"]],
    ["app.js", ["app.js", "text/javascript; charset=utf-8"]],
    ["style.css", ["style.css", "text/css; charset=utf-8"]],
]);

async function startServer() {
    const token = randomBytes(32).toString("hex");
    const prefix = `/${token}/`;
    const server = createServer(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "no-referrer");
        try {
            const origin = `http://127.0.0.1:${server.address().port}`;
            if (req.headers.host !== new URL(origin).host || !req.url?.startsWith(prefix)) {
                res.writeHead(404).end();
                return;
            }
            const route = req.url.slice(prefix.length);
            if (route === "favicon.ico" && req.method === "GET") {
                res.writeHead(204).end();
                return;
            }
            if (req.method === "GET" && assets.has(route)) {
                const [file, type] = assets.get(route);
                const nonce = randomBytes(16).toString("hex");
                res.setHeader("Content-Security-Policy", `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`);
                res.setHeader("Content-Type", type);
                const content = await readFile(new URL(file, import.meta.url), "utf8");
                res.end(content.replaceAll("NONCE_PLACEHOLDER", nonce));
                return;
            }
            let result;
            if (route === "api/state" && req.method === "GET") {
                result = await manager.snapshot();
            } else if (req.method === "POST" && ["api/plan", "api/approve", "api/refresh"].includes(route)) {
                if (req.headers.origin !== origin || req.headers["content-type"] !== "application/json") {
                    res.writeHead(403).end();
                    return;
                }
                let body = "";
                for await (const chunk of req) {
                    body += chunk;
                    if (Buffer.byteLength(body) > 65536) throw new Error("Request is too large.");
                }
                const input = JSON.parse(body);
                if (route === "api/plan") result = await manager.plan(input);
                if (route === "api/approve") result = await manager.approve(input);
                if (route === "api/refresh") result = await manager.refresh();
            } else {
                res.writeHead(404).end();
                return;
            }
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(result));
        } catch (error) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: error.message }));
        }
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    return { server, url: `http://127.0.0.1:${server.address().port}${prefix}` };
}

await joinSession({
    canvases: { definitions: [createCanvas({
        id: "azure-demo-manager",
        displayName: "Azure demo manager",
        description: "List repository demos, inspect Azure inventory, and run asynchronous Terraform plans with explicit apply/destroy approval.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        actions: [
            {
                name: "status",
                description: "Read demo inventory and durable job progress; does not change Azure resources.",
                handler: async () => {
                    const state = await manager.snapshot();
                    return {
                        demos: state.demos.map(({ id, title, resources, target, dependents, cloud }) => ({ id, title, resources, target, dependents, cloud })),
                        jobs: state.jobs,
                    };
                },
            },
            {
                name: "refresh",
                description: "Start a read-only asynchronous Azure resource inventory refresh.",
                handler: () => manager.refresh(),
            },
        ],
        open: async (ctx) => {
            let entry = servers.get(ctx.instanceId);
            if (!entry) {
                entry = await startServer();
                servers.set(ctx.instanceId, entry);
            }
            return { title: "Azure demo manager", url: entry.url };
        },
        onClose: async (ctx) => {
            const entry = servers.get(ctx.instanceId);
            if (entry) {
                servers.delete(ctx.instanceId);
                entry.server.closeAllConnections();
                await new Promise((resolve) => entry.server.close(resolve));
            }
        },
    })] },
});
