import { readdir, readFile, mkdir, writeFile, rename, open, rm, rmdir, stat } from "node:fs/promises";
import { resolve, join, basename } from "node:path";
import { homedir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export async function json(path, fallback) {
    try { return JSON.parse(await readFile(path, "utf8")); }
    catch (error) {
        if (error.code === "ENOENT" && arguments.length > 1) return fallback;
        throw error;
    }
}

export async function save(path, value) {
    const temp = `${path}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
    await rename(temp, path);
}

export async function planDigest(path) {
    return createHash("sha256").update(await readFile(path)).digest("hex");
}

export function alive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return true; }
    catch (error) {
        if (error.code === "ESRCH") return false;
        if (error.code === "EPERM") return true;
        throw error;
    }
}

function stateResources(state) {
    return (state.resources ?? []).flatMap((resource) =>
        (resource.instances ?? []).map((instance) => ({
            mode: resource.mode, type: resource.type, attributes: instance.attributes ?? {},
        })));
}

function resourceScope(id) {
    return typeof id === "string" ? /^\/subscriptions\/([^/]+)\/resourceGroups\/([^/]+)/i.exec(id) : null;
}

export async function inventory(root) {
    const catalog = await readFile(join(root, "README.md"), "utf8");
    const demos = [];
    for (const dir of await readdir(root, { withFileTypes: true })) {
        if (!dir.isDirectory() || dir.name.startsWith(".")) continue;
        let readme;
        try { readme = await readFile(join(root, dir.name, "README.md"), "utf8"); }
        catch (error) { if (error.code === "ENOENT") continue; throw error; }
        const infra = join(root, dir.name, "infra");
        let files = [];
        try { files = await readdir(infra); }
        catch (error) { if (error.code !== "ENOENT") throw error; }
        const configs = await Promise.all(files.filter((f) => f.endsWith(".tf")).map((f) => readFile(join(infra, f), "utf8")));
        const source = configs.join("\n");
        const variables = [...source.matchAll(/variable\s+"([^"]+)"\s*\{([\s\S]*?)(?=\n(?:variable|locals|resource|data|provider|output|terraform)\b|$)/g)]
            .map((match) => ({ name: match[1], required: !/\bdefault\s*=/.test(match[2]) }));
        const state = await json(join(infra, "terraform.tfstate"), {});
        const resources = stateResources(state);
        const managed = resources.filter((r) => r.mode === "managed");
        const groups = managed.filter((r) => r.type === "azurerm_resource_group")
            .map((r) => ({ name: r.attributes.name, id: r.attributes.id }))
            .filter((g) => resourceScope(g.id));
        const targets = groups.map((g) => ({ subscription: resourceScope(g.id)[1], resourceGroup: g.name }));
        const appIds = managed.map((r) => r.attributes.id).filter((id) => typeof id === "string" && /\/providers\/Microsoft\.App\/containerApps\/[^/]+$/i.test(id));
        const row = catalog.split("\n").find((line) => line.startsWith("| [") && line.includes(`](${dir.name}/)`));
        const liveUrl = row?.match(/\]\((https:\/\/[^)\s]*azurecontainerapps\.io\/?)\)/)?.[1];
        let workspace = "default";
        try { workspace = (await readFile(join(infra, ".terraform/environment"), "utf8")).trim(); }
        catch (error) { if (error.code !== "ENOENT") throw error; }
        const remote = /\bbackend\s+"(?!local")[^"]+"|\bcloud\s*\{/.test(source);
        demos.push({
            id: dir.name, title: readme.match(/^#\s+(.+)$/m)?.[1] ?? dir.name,
            description: row?.split("|")[2]?.trim() ?? "",
            liveUrl, terraform: configs.length > 0, resources: managed.length,
            target: targets.length === 1 ? targets[0] : null,
            problem: remote ? "Remote backend is not supported by this local-state manager." :
                workspace !== "default" ? "Select the default Terraform workspace outside this canvas first." :
                targets.length > 1 ? "Multiple managed resource groups require a dedicated deployment workflow." : null,
            varFiles: files.filter((f) => /\.tfvars(?:\.json)?$/.test(f)).sort(),
            variables, appIds, groups,
            references: JSON.stringify(resources.map((r) => r.attributes)).toLowerCase(),
        });
    }
    for (const demo of demos) {
        demo.dependents = demos.filter((other) => other.id !== demo.id && other.resources > 0 &&
            demo.groups.some((g) => other.references.includes(g.id.toLowerCase()))).map((other) => other.id);
    }
    for (const demo of demos) {
        delete demo.references;
        delete demo.groups;
    }
    return demos.sort((a, b) => a.title.localeCompare(b.title));
}

export function validateTarget(target) {
    if (!target || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target.subscription) ||
        !/^[a-z0-9][a-z0-9_.()-]{0,89}$/i.test(target.resourceGroup)) {
        throw new Error("Supply a subscription UUID and a resource group name.");
    }
}

export function checkDemo(demo, target, operation) {
    validateTarget(target);
    if (!demo?.terraform) throw new Error("This demo has no Terraform configuration.");
    if (demo.problem) throw new Error(demo.problem);
    if (demo.target && (demo.target.subscription.toLowerCase() !== target.subscription.toLowerCase() ||
        demo.target.resourceGroup.toLowerCase() !== target.resourceGroup.toLowerCase())) {
        throw new Error("The confirmed target does not match the existing Terraform state.");
    }
    if (operation === "destroy" && !demo.resources) throw new Error("No owned resources in local Terraform state; destroy is disabled.");
    if (operation === "destroy" && demo.dependents.length) {
        throw new Error(`Shared infrastructure is still used by: ${demo.dependents.join(", ")}.`);
    }
}

export function confirmation(job) {
    return `${job.operation === "destroy" ? "DESTROY" : "APPLY"} ${job.demoId} ${job.target.subscription} ${job.target.resourceGroup}`;
}

export async function fingerprint(root, demoId) {
    const infra = join(root, demoId, "infra");
    const hash = createHash("sha256");
    async function walk(dir, relative = "") {
        for (const file of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
            if (file.name === ".terraform" || file.name.endsWith(".tfplan") || file.name.endsWith(".backup")) continue;
            const name = join(relative, file.name);
            if (file.isSymbolicLink()) throw new Error("Symlinked infrastructure inputs are not supported.");
            if (file.isDirectory()) await walk(join(dir, file.name), name);
            else {
                hash.update(name);
                hash.update(await readFile(join(dir, file.name)));
            }
        }
    }
    await walk(infra);
    return hash.digest("hex");
}

export class Manager {
    constructor(root, storage) {
        this.root = resolve(root);
        const repoKey = createHash("sha256").update(this.root).digest("hex").slice(0, 20);
        this.storage = storage ?? join(process.env.COPILOT_HOME ?? join(homedir(), ".copilot"), "extensions", "azure-demo-manager", "artifacts", repoKey);
    }

    async init() {
        await mkdir(join(this.storage, "jobs"), { recursive: true, mode: 0o700 });
    }

    async jobs() {
        await this.init();
        const ids = await readdir(join(this.storage, "jobs"));
        const jobs = await Promise.all(ids.filter((id) => /^[0-9a-f-]{36}$/.test(id))
            .map((id) => json(join(this.storage, "jobs", id, "job.json"))));
        for (const job of jobs) {
            if (["queued", "planning", "applying", "refreshing"].includes(job.status) &&
                Date.now() - Date.parse(job.updatedAt) > 15000 && !alive(job.pid)) {
                job.status = "interrupted";
                job.error = "Worker stopped. Inspect the local log and Terraform state before retrying; no operation was replayed.";
                await save(join(this.storage, "jobs", job.id, "job.json"), job);
            }
        }
        return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    async snapshot() {
        const [demos, jobs, profiles, cloud] = await Promise.all([
            inventory(this.root), this.jobs(), json(join(this.storage, "profiles.json"), {}),
            json(join(this.storage, "cloud.json"), {}),
        ]);
        return {
            root: this.root,
            demos: demos.map((demo) => ({
                ...demo, profile: profiles[demo.id] ?? {}, cloud: cloud[demo.id] ?? null,
            })),
            jobs: jobs.slice(0, 40),
        };
    }

    async acquire(jobId) {
        await this.init();
        const path = join(this.storage, "operation.lock");
        try { await mkdir(path, { mode: 0o700 }); }
        catch (error) {
            if (error.code !== "EEXIST") throw error;
            const owner = await json(join(path, "owner.json"), null);
            const age = Date.now() - (await stat(path)).mtimeMs;
            if (!owner || (age < 15000 && !owner.pid) || alive(owner.pid) || alive(owner.childPid)) {
                throw new Error("Another operation is running in this checkout. Wait for it to finish.");
            }
            await rm(join(path, "owner.json"));
            await rmdir(path);
            return this.acquire(jobId);
        }
        await save(join(path, "owner.json"), { jobId, pid: process.pid });
    }

    async release(jobId) {
        const path = join(this.storage, "operation.lock");
        const owner = await json(join(path, "owner.json"), null);
        if (owner?.jobId === jobId) {
            await rm(join(path, "owner.json"));
            await rmdir(path);
        }
    }

    async launch(job, mode, input) {
        const dir = join(this.storage, "jobs", job.id);
        await this.acquire(job.id);
        try {
            await mkdir(dir, { recursive: true, mode: 0o700 });
            await save(join(dir, "job.json"), job);
            if (input) await save(join(dir, "input.json"), input);
            const log = await open(join(dir, "terraform.log"), "a", 0o600);
            try {
                // In the desktop app process.execPath can be the Copilot executable, not Node.
                const child = spawn("node", [
                    fileURLToPath(new URL("./worker.mjs", import.meta.url)),
                    this.root, this.storage, job.id, mode,
                ], { detached: true, stdio: ["ignore", log.fd, log.fd] });
                await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
                // Hand off ownership before returning; the worker waits for this record.
                await save(join(this.storage, "operation.lock", "owner.json"), { jobId: job.id, pid: child.pid });
                child.unref();
            } finally { await log.close(); }
        } catch (error) {
            job.status = "failed";
            job.error = error.message;
            await save(join(dir, "job.json"), job);
            await this.release(job.id);
            throw error;
        }
        return { jobId: job.id, status: job.status };
    }

    async refresh() {
        await this.jobs();
        const now = new Date().toISOString();
        const job = { id: randomUUID(), operation: "refresh", status: "queued", createdAt: now, updatedAt: now };
        job.logPath = join(this.storage, "jobs", job.id, "terraform.log");
        return this.launch(job, "refresh");
    }

    async plan(input) {
        const { demoId, operation, target, varFile = "", variables = {} } = input;
        if (!["deploy", "destroy"].includes(operation)) throw new Error("Choose deploy or destroy.");
        const demo = (await inventory(this.root)).find((d) => d.id === demoId);
        checkDemo(demo, target, operation);
        if (varFile && (!demo.varFiles.includes(varFile) || basename(varFile) !== varFile)) throw new Error("Select an existing infra tfvars file.");
        if (!variables || typeof variables !== "object" || Array.isArray(variables)) throw new Error("Variables must be a JSON object.");
        if (Object.keys(variables).some((key) => !demo.variables.some((v) => v.name === key))) throw new Error("Unknown Terraform variable.");
        if (Object.keys(variables).some((key) => /(?:password|client_secret|api_key|access_token|storage_key)$/i.test(key))) {
            throw new Error("Do not enter credentials. Use managed identities and Key Vault URI references.");
        }
        const now = new Date().toISOString();
        const job = {
            id: randomUUID(), demoId, operation, target, status: "queued",
            createdAt: now, updatedAt: now, varFile,
        };
        job.logPath = join(this.storage, "jobs", job.id, "terraform.log");
        await this.init();
        const result = await this.launch(job, "plan", { variables });
        const profiles = await json(join(this.storage, "profiles.json"), {});
        profiles[demoId] = { target, varFile, variables };
        await save(join(this.storage, "profiles.json"), profiles);
        return result;
    }

    async approve({ jobId, phrase, authorized }) {
        if (!/^[0-9a-f-]{36}$/.test(jobId)) throw new Error("Invalid job ID.");
        const job = (await this.jobs()).find((j) => j.id === jobId);
        if (job?.status !== "awaiting_approval") throw new Error("This plan is not awaiting approval.");
        if (authorized !== true || phrase !== confirmation(job)) throw new Error("Confirm authorization and type the exact target confirmation.");
        if (Date.now() - Date.parse(job.plannedAt) > 30 * 60 * 1000) throw new Error("Plan expired. Create and review a new plan.");
        const demo = (await inventory(this.root)).find((d) => d.id === job.demoId);
        checkDemo(demo, job.target, job.operation);
        if (await fingerprint(this.root, job.demoId) !== job.fingerprint) throw new Error("Infrastructure or state changed. Create a new plan.");
        if (await planDigest(join(this.storage, "jobs", job.id, "plan.tfplan")) !== job.planDigest) throw new Error("Saved plan changed. Create a new plan.");
        job.status = "queued";
        job.authorizedAt = new Date().toISOString();
        return this.launch(job, "apply");
    }
}

export function summarizePlan(plan, target, operation) {
    validateTarget(target);
    const changes = [];
    for (const change of plan.resource_changes ?? []) {
        if (change.mode !== "managed" || change.change.actions.every((a) => a === "no-op" || a === "read")) continue;
        if (operation === "deploy" && change.change.actions.includes("delete")) {
            throw new Error(`Deploy would delete or replace ${change.address}. Correct the inputs; use a separately reviewed destroy for deletion.`);
        }
        const scopes = new Set();
        for (const values of [change.change.before, change.change.after]) {
            if (!values) continue;
            for (const id of [values.id, values.parent_id, values.scope]) {
                const subscription = typeof id === "string" ? /^\/subscriptions\/([^/]+)/i.exec(id)?.[1] : null;
                if (subscription && subscription.toLowerCase() !== target.subscription.toLowerCase()) {
                    throw new Error(`Plan changes ${change.address} outside the confirmed subscription.`);
                }
                const match = resourceScope(id);
                if (match) scopes.add(`/subscriptions/${match[1]}/resourceGroups/${match[2]}`);
            }
            const isRole = change.type === "azurerm_role_assignment";
            const azureId = resourceScope(values.id) ?? resourceScope(values.parent_id) ?? resourceScope(values.scope);
            const group = values.resource_group_name ?? azureId?.[2] ??
                (change.type === "azurerm_resource_group" ? values.name : null);
            if ((azureId && azureId[1].toLowerCase() !== target.subscription.toLowerCase()) ||
                (!isRole && group && group.toLowerCase() !== target.resourceGroup.toLowerCase())) {
                throw new Error(`Plan changes ${change.address} outside the confirmed target. Use its dedicated deployment workflow.`);
            }
            if (!isRole && !group) throw new Error(`Cannot establish the target scope of ${change.address}; apply is disabled.`);
        }
        changes.push({ address: change.address, actions: change.change.actions, scopes: [...scopes] });
    }
    return changes;
}
