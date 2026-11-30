import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { Manager, json, save, inventory, checkDemo, fingerprint, summarizePlan, planDigest } from "./manager.mjs";

const [root, storage, jobId, mode] = process.argv.slice(2);
const manager = new Manager(root, storage);
const dir = join(storage, "jobs", jobId);
const jobPath = join(dir, "job.json");
const job = await json(jobPath);
const env = { ...process.env };
for (const key of Object.keys(env)) {
    if (/^(TF_CLI_ARGS|TF_VAR_|ARM_)/.test(key) || ["TF_DATA_DIR", "TF_CLI_CONFIG_FILE"].includes(key)) delete env[key];
}
Object.assign(env, {
    AZURE_CONFIG_DIR: join(homedir(), ".azure-365"),
    AZD_CONFIG_DIR: join(homedir(), ".azd-365"),
    TF_IN_AUTOMATION: "1", TF_INPUT: "0", TF_WORKSPACE: "default",
    ARM_USE_CLI: "true", ARM_USE_MSI: "false", ARM_USE_OIDC: "false",
});
if (job.target) env.ARM_SUBSCRIPTION_ID = job.target.subscription;
process.umask(0o077);

async function update(values) {
    Object.assign(job, values, { pid: process.pid, updatedAt: new Date().toISOString() });
    await save(jobPath, job);
}

function run(command, args, { capture = false, accepted = [0] } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd: root, env, stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"] });
        if (child.pid) writeFileSync(join(storage, "operation.lock", "owner.json"), JSON.stringify({ jobId, pid: process.pid, childPid: child.pid }), { mode: 0o600 });
        const chunks = [];
        let bytes = 0;
        child.stdout?.on("data", (chunk) => {
            bytes += chunk.length;
            if (bytes > 64 * 1024 * 1024) child.kill("SIGTERM");
            else chunks.push(chunk);
        });
        child.once("error", reject);
        child.once("close", (code, signal) => {
            writeFileSync(join(storage, "operation.lock", "owner.json"), JSON.stringify({ jobId, pid: process.pid }), { mode: 0o600 });
            if (bytes > 64 * 1024 * 1024) reject(new Error("Command output exceeded the local capture limit."));
            else if (!accepted.includes(code)) reject(new Error(`${command} ${args.find((arg) => !arg.startsWith("-")) ?? ""} failed (${signal ?? code}). Inspect the private terraform.log; no retry was attempted.`));
            else resolve({ code, output: Buffer.concat(chunks).toString("utf8") });
        });
    });
}

async function refresh() {
    await update({ status: "refreshing", phase: "Reading Azure resource inventory (no changes)" });
    const cloud = {};
    for (const demo of await inventory(root)) {
        if (!demo.target) continue;
        await update({ phase: `Reading Azure: ${demo.id}` });
        try {
            const { output } = await run("az", [
                "resource", "list", "--subscription", demo.target.subscription,
                "--resource-group", demo.target.resourceGroup,
                "--query", "[].id", "--output", "json", "--only-show-errors",
            ], { capture: true });
            const ids = JSON.parse(output).map((id) => id.toLowerCase());
            cloud[demo.id] = {
                status: demo.appIds.length && demo.appIds.every((id) => ids.includes(id.toLowerCase())) ? "app_exists" : "check_required",
                checkedAt: new Date().toISOString(), resources: ids.length,
            };
        } catch (error) {
            cloud[demo.id] = { status: "unknown", checkedAt: new Date().toISOString(), error: error.message };
        }
    }
    await save(join(storage, "cloud.json"), cloud);
    const errors = Object.values(cloud).filter((entry) => entry.status === "unknown").length;
    await update({ status: errors ? "completed_with_errors" : "succeeded", phase: errors ? `Inventory finished; ${errors} Azure reads failed. See demo status and private log.` : "Azure inventory complete" });
}

async function terraform() {
    const demo = (await inventory(root)).find((d) => d.id === job.demoId);
    checkDemo(demo, job.target, job.operation);
    const infra = join(root, job.demoId, "infra");
    const tf = (args, options) => run("terraform", [`-chdir=${infra}`, ...args], options);
    await update({ status: mode === "apply" ? "applying" : "planning", phase: "Checking the explicit Azure subscription" });
    const { output } = await run("az", ["account", "show", "--subscription", job.target.subscription, "--query", "id", "-o", "tsv"], { capture: true });
    if (output.trim().toLowerCase() !== job.target.subscription.toLowerCase()) throw new Error("Azure account does not match the confirmed subscription.");
    if (mode === "apply") {
        if (!job.authorizedAt || Date.now() - Date.parse(job.plannedAt) > 30 * 60 * 1000) throw new Error("Missing authorization or expired plan.");
        if (await fingerprint(root, job.demoId) !== job.fingerprint) throw new Error("Infrastructure or state changed after review. Create a new plan.");
        if (await planDigest(join(dir, "plan.tfplan")) !== job.planDigest) throw new Error("Saved plan changed after review. Create a new plan.");
        await update({ phase: `Applying the exact approved ${job.operation} plan` });
        await tf(["apply", "-input=false", "-no-color", "-lock-timeout=60s", join(dir, "plan.tfplan")]);
        const cloud = await json(join(storage, "cloud.json"), {});
        delete cloud[job.demoId];
        await save(join(storage, "cloud.json"), cloud);
        await update({ status: "succeeded", phase: "Terraform finished. Runtime authentication, published content and health must be checked separately." });
        return;
    }
    if (!demo.resources) {
        const exists = await run("az", ["group", "exists", "--subscription", job.target.subscription, "--name", job.target.resourceGroup, "-o", "tsv"], { capture: true });
        if (exists.output.trim() !== "false") throw new Error("The resource group exists but has no owned local state. Restore or import the original state first.");
    }
    const input = await json(join(dir, "input.json"), null);
    if (!input) throw new Error("Job input was not committed; no plan was run.");
    const variables = { ...input.variables };
    if (demo.variables.some((v) => v.name === "subscription_id")) variables.subscription_id = job.target.subscription;
    if (demo.variables.some((v) => v.name === "resource_group_name")) variables.resource_group_name = job.target.resourceGroup;
    await save(join(dir, "inputs.tfvars.json"), variables);
    await update({ phase: "Terraform init (no backend migration or upgrade)" });
    await tf(["init", "-input=false", "-no-color"]);
    const before = await fingerprint(root, job.demoId);
    await update({ phase: `Planning ${job.operation}; no resources are changed` });
    const args = ["plan", "-input=false", "-no-color", "-lock-timeout=60s", "-detailed-exitcode", `-out=${join(dir, "plan.tfplan")}`];
    if (job.operation === "destroy") args.push("-destroy");
    if (job.varFile) args.push(`-var-file=${join(infra, job.varFile)}`);
    args.push(`-var-file=${join(dir, "inputs.tfvars.json")}`);
    await tf(args, { accepted: [0, 2] });
    const shown = await tf(["show", "-json", join(dir, "plan.tfplan")], { capture: true });
    const plan = JSON.parse(shown.output);
    if (plan.errored || plan.complete === false || plan.deferred_changes?.length) throw new Error("Terraform plan is incomplete or contains deferred changes.");
    const changes = summarizePlan(plan, job.target, job.operation);
    if (await fingerprint(root, job.demoId) !== before) throw new Error("Inputs changed during planning. Create a new plan.");
    await update({
        status: changes.length ? "awaiting_approval" : "succeeded",
        phase: changes.length ? "Plan ready. Review resource actions and explicitly authorize the target." : "No Terraform changes.",
        changes, fingerprint: before, plannedAt: new Date().toISOString(),
        planDigest: await planDigest(join(dir, "plan.tfplan")),
    });
}

try {
    // The launcher owns the lock until the worker PID has been durably recorded.
    let handedOff = false;
    for (let attempt = 0; attempt < 50; attempt++) {
        const owner = await json(join(storage, "operation.lock", "owner.json"), null);
        if (owner?.jobId === jobId && owner.pid === process.pid) { handedOff = true; break; }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!handedOff) throw new Error("Worker lock handoff failed.");
    if (mode === "refresh") await refresh();
    else if (["plan", "apply"].includes(mode)) await terraform();
    else throw new Error("Unknown worker mode.");
} catch (error) {
    process.stderr.write(`${error.stack ?? error.message}\n`);
    await update({ status: "failed", error: error.message, phase: "Stopped; no automatic retry" });
} finally {
    await manager.release(jobId);
}
