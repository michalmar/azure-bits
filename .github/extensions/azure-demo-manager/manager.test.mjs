import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    Manager, inventory, checkDemo, summarizePlan, confirmation, save, json,
} from "./manager.mjs";

const subscription = "11111111-1111-1111-1111-111111111111";
const target = { subscription, resourceGroup: "rg-demo" };
const groupId = `/subscriptions/${subscription}/resourceGroups/rg-demo`;
const appId = `${groupId}/providers/Microsoft.App/containerApps/demo`;

function state(group = "rg-demo", references = []) {
    const id = `/subscriptions/${subscription}/resourceGroups/${group}`;
    return {
        version: 4, serial: 1, resources: [
            { mode: "managed", type: "azurerm_resource_group", name: "demo", instances: [{ attributes: { id, name: group } }] },
            { mode: "managed", type: "azapi_resource", name: "app", instances: [{ attributes: { id: `${id}/providers/Microsoft.App/containerApps/demo` } }] },
            ...references.map((ref) => ({ mode: "data", type: "azapi_resource", name: "shared", instances: [{ attributes: { id: ref } }] })),
        ],
    };
}

function plan(actions = ["update"], before = { id: appId, parent_id: groupId }, after = before) {
    return { resource_changes: [{ mode: "managed", type: "azapi_resource", address: "azapi_resource.app", change: { actions, before, after } }] };
}

async function fixture(t) {
    const root = await mkdtemp(join(tmpdir(), "azure-demo-manager-test-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(join(root, "demo", "infra"), { recursive: true });
    await writeFile(join(root, "README.md"), "# Demos\n| [Demo](demo/) | Example | [Live](https://demo.example.azurecontainerapps.io/) |\n");
    await writeFile(join(root, "demo", "README.md"), "# Test demo\n");
    await writeFile(join(root, "demo", "infra", "main.tf"), 'variable "subscription_id" { type = string }\nvariable "resource_group_name" { type = string }\nvariable "container_image" {\n type = string\n default = ""\n}\n');
    await save(join(root, "demo", "infra", "terraform.tfstate"), state());
    const manager = new Manager(root, join(root, "storage"));
    return { root, manager };
}

async function waitFor(manager, id, statuses) {
    for (let i = 0; i < 160; i++) {
        const job = (await manager.jobs()).find((j) => j.id === id);
        if (statuses.includes(job.status)) {
            // Terminal metadata is written just before lock release.
            if (!(await json(join(manager.storage, "operation.lock", "owner.json"), null))) return job;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail(`Job ${id} did not finish: ${JSON.stringify(await manager.jobs())}`);
}

async function fakeCommands(t, root) {
    const bin = join(root, "bin");
    await mkdir(bin);
    const fake = `#!${process.execPath}
import {readFileSync,writeFileSync,appendFileSync,existsSync} from "node:fs";
import {join,basename} from "node:path";
const args=process.argv.slice(2);
const name=basename(process.argv[1]);
const root=${JSON.stringify(root)};
const command=name==="terraform"?args[1]:args[0];
appendFileSync(join(root,"calls.jsonl"),JSON.stringify({name,args,env:{
azure:process.env.AZURE_CONFIG_DIR,azd:process.env.AZD_CONFIG_DIR,sub:process.env.ARM_SUBSCRIPTION_ID,
tfArgs:process.env.TF_CLI_ARGS,tfVar:process.env.TF_VAR_bad
}})+"\\n");
if(name==="az"){
 if(command==="account")process.stdout.write(${JSON.stringify(subscription)});
 else if(command==="group")process.stdout.write("false");
 else process.stdout.write(JSON.stringify([${JSON.stringify(appId)}]));
}else if(command==="plan"){
 await new Promise(r=>setTimeout(r,150));
 if(existsSync(join(root,"fail"))) {process.stderr.write("PRIVATE_RAW_DIAGNOSTIC");process.exit(1);}
 const output=args.find(a=>a.startsWith("-out=")).slice(5);
 writeFileSync(output,readFileSync(join(root,"fixture-plan.json")));
 process.stdout.write("Full local plan output\\n");
 process.exit(2);
}else if(command==="show"){
 process.stdout.write(readFileSync(args.at(-1)));
}else if(command==="apply"){
 writeFileSync(join(root,"applied"),args.at(-1));
}`;
    await writeFile(join(bin, "terraform"), fake, { mode: 0o700 });
    await writeFile(join(bin, "az"), fake, { mode: 0o700 });
    await save(join(root, "fixture-plan.json"), plan());
    const old = { PATH: process.env.PATH, TF_CLI_ARGS: process.env.TF_CLI_ARGS, TF_VAR_bad: process.env.TF_VAR_bad };
    process.env.PATH = `${bin}:${process.env.PATH}`;
    process.env.TF_CLI_ARGS = "-destroy";
    process.env.TF_VAR_bad = "not-approved";
    t.after(() => {
        for (const [key, value] of Object.entries(old)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
}

test("inventory discovers catalog URLs, required inputs and shared dependencies", async (t) => {
    const { root } = await fixture(t);
    await mkdir(join(root, "dependent", "infra"), { recursive: true });
    await writeFile(join(root, "dependent", "README.md"), "# Dependent\n");
    await writeFile(join(root, "dependent", "infra", "main.tf"), "");
    await save(join(root, "dependent", "infra", "terraform.tfstate"), state("rg-dependent", [`${groupId}/providers/Microsoft.Storage/storageAccounts/shared`]));
    const demos = await inventory(root);
    const demo = demos.find((d) => d.id === "demo");
    assert.deepEqual(demo.dependents, ["dependent"]);
    assert.deepEqual(demo.variables.filter((v) => v.required).map((v) => v.name), ["subscription_id", "resource_group_name"]);
    assert.equal(demo.liveUrl, "https://demo.example.azurecontainerapps.io/");
    assert.throws(() => checkDemo(demo, target, "destroy"), /Shared infrastructure/);
    assert.throws(() => checkDemo(demo, { ...target, resourceGroup: "wrong" }, "deploy"), /does not match/);
});

test("plan guards reject deletes on deploy, unknown scopes and out-of-target changes", () => {
    assert.throws(() => summarizePlan(plan(["delete"]), target, "deploy"), /delete or replace/);
    assert.throws(() => summarizePlan(plan(["create"], null, { name: "unknown" }), target, "deploy"), /Cannot establish/);
    assert.throws(() => summarizePlan(plan(["update"], { id: appId.replace("rg-demo", "rg-other") }), target, "deploy"), /outside/);
    const deletion = summarizePlan(plan(["delete"], { id: appId }, null), target, "destroy");
    assert.equal(deletion[0].address, "azapi_resource.app");
    assert.equal(deletion[0].scopes[0], groupId);
    assert.deepEqual(summarizePlan(plan(["no-op"]), target, "deploy"), []);
});

test("asynchronous plan persists across controllers and only applies the explicitly approved saved plan", async (t) => {
    const { root, manager } = await fixture(t);
    await fakeCommands(t, root);
    const started = await manager.plan({ demoId: "demo", operation: "deploy", target });
    assert.equal(started.status, "queued");
    await assert.rejects(manager.refresh(), /Another operation/);
    const resumed = new Manager(root, manager.storage);
    const job = await waitFor(resumed, started.jobId, ["awaiting_approval", "failed"]);
    assert.equal(job.status, "awaiting_approval", job.error);
    assert.equal(await json(join(root, "applied"), null), null);
    await assert.rejects(resumed.approve({ jobId: job.id, phrase: "yes", authorized: true }), /exact target/);
    const calls = (await readFile(join(root, "calls.jsonl"), "utf8")).trim().split("\n").map(JSON.parse);
    assert(calls.every((c) => c.env.azure.endsWith("/.azure-365") && c.env.azd.endsWith("/.azd-365")));
    assert(calls.every((c) => c.env.tfArgs === undefined && c.env.tfVar === undefined));
    assert(calls.find((c) => c.name === "terraform").env.sub === subscription);
    const privateMode = (await stat(join(manager.storage, "jobs", job.id, "inputs.tfvars.json"))).mode & 0o777;
    assert.equal(privateMode, 0o600);
    await resumed.approve({ jobId: job.id, phrase: confirmation(job), authorized: true });
    const done = await waitFor(resumed, job.id, ["succeeded", "failed"]);
    assert.equal(done.status, "succeeded", done.error);
    assert.equal(await readFile(join(root, "applied"), "utf8"), join(manager.storage, "jobs", job.id, "plan.tfplan"));
    await assert.rejects(resumed.approve({ jobId: job.id, phrase: confirmation(job), authorized: true }), /not awaiting/);
});

test("changed inputs and expired plans cannot be applied", async (t) => {
    const { root, manager } = await fixture(t);
    await fakeCommands(t, root);
    const started = await manager.plan({ demoId: "demo", operation: "deploy", target });
    const job = await waitFor(manager, started.jobId, ["awaiting_approval", "failed"]);
    assert.equal(job.status, "awaiting_approval", job.error);
    const path = join(manager.storage, "jobs", job.id, "job.json");
    const original = job.plannedAt;
    job.plannedAt = new Date(Date.now() - 31 * 60 * 1000).toISOString();
    await save(path, job);
    await assert.rejects(manager.approve({ jobId: job.id, phrase: confirmation(job), authorized: true }), /expired/);
    job.plannedAt = original;
    await save(path, job);
    const savedPlanPath = join(manager.storage, "jobs", job.id, "plan.tfplan");
    const savedPlan = await readFile(savedPlanPath);
    await writeFile(savedPlanPath, "{}");
    await assert.rejects(manager.approve({ jobId: job.id, phrase: confirmation(job), authorized: true }), /Saved plan changed/);
    await writeFile(savedPlanPath, savedPlan);
    await writeFile(join(root, "demo", "infra", "main.tf"), "# changed");
    await assert.rejects(manager.approve({ jobId: job.id, phrase: confirmation(job), authorized: true }), /changed/);
});

test("role assignments cannot bypass the target subscription at subscription scope", () => {
    const rolePlan = {
        resource_changes: [{
            mode: "managed", type: "azurerm_role_assignment", address: "azurerm_role_assignment.shared",
            change: { actions: ["create"], before: null, after: { scope: "/subscriptions/22222222-2222-2222-2222-222222222222" } },
        }],
    };
    assert.throws(() => summarizePlan(rolePlan, target, "deploy"), /outside the confirmed subscription/);
});

test("failed plans expose failure without returning private diagnostics or auto-applying", async (t) => {
    const { root, manager } = await fixture(t);
    await fakeCommands(t, root);
    await writeFile(join(root, "fail"), "1");
    const started = await manager.plan({ demoId: "demo", operation: "destroy", target });
    const job = await waitFor(manager, started.jobId, ["failed"]);
    assert.match(job.error, /failed/);
    assert(!JSON.stringify(await manager.snapshot()).includes("PRIVATE_RAW_DIAGNOSTIC"));
    const calls = (await readFile(join(root, "calls.jsonl"), "utf8")).trim().split("\n").map(JSON.parse);
    assert(calls.some((c) => c.args.includes("-destroy")));
    assert(!calls.some((c) => c.args.includes("apply")));
});

test("read-only Azure refresh verifies app IDs rather than assuming deployed from state", async (t) => {
    const { root, manager } = await fixture(t);
    await fakeCommands(t, root);
    const job = await manager.refresh();
    await waitFor(manager, job.jobId, ["succeeded", "failed"]);
    const snapshot = await manager.snapshot();
    assert.equal(snapshot.demos[0].cloud.status, "app_exists");
    const calls = await readFile(join(root, "calls.jsonl"), "utf8");
    assert(!calls.includes('"name":"terraform"'));
});

test("a surviving command retains the checkout lock even if its worker has exited", async (t) => {
    const { manager } = await fixture(t);
    await manager.init();
    const lock = join(manager.storage, "operation.lock");
    await mkdir(lock);
    await save(join(lock, "owner.json"), { jobId: "orphan", pid: 99999999, childPid: process.pid });
    await assert.rejects(manager.acquire("new-job"), /Another operation/);
    await save(join(lock, "owner.json"), { jobId: "orphan", pid: 99999999 });
    await manager.acquire("new-job");
    assert.equal((await json(join(lock, "owner.json"))).jobId, "new-job");
    await manager.release("new-job");
});
