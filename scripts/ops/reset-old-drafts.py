"""One-off operator for the explicitly identified card-credit deployment.

Usage: python3 scripts/ops/reset-old-drafts.py /path/to/operation.json
The operation file is created after inspecting the live ingress and deployment.
No Mongo credentials leave the pod. Existing application login/catalog data survives.
"""
import gzip
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

state = json.loads(Path(sys.argv[1]).read_text())
if state["namespace"] != "card-credit" or state["database"] != "card-credit":
    raise RuntimeError("This operator only targets card-credit")
base = ["kubectl", "--context", state["context"], "-n", state["namespace"]]
root = Path(state["backupDirectory"])
source = Path(__file__).with_name("mongo-draft-cleanup.mjs").read_bytes()


def kubectl(*args, **kwargs):
    return subprocess.run(base + list(args), check=True, **kwargs)


def mongo(action):
    result = kubectl(
        "exec", "-i", state["pod"], "-c", "backend", "--", "env", "NODE_OPTIONS=",
        "CLEANUP_EXPECTED_DB=" + state["database"], "CLEANUP_ACTION=" + action,
        "CLEANUP_ARCHIVE=" + state["archive"], "node", "--input-type=module", "-",
        input=source, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    return json.loads(result.stdout)


def download(remote, local):
    with local.open("xb") as output:
        os.chmod(local, 0o600)
        kubectl("exec", state["pod"], "-c", "backend", "--", "cat", remote, stdout=output)


kubectl("wait", "--for=condition=Ready", "pod/" + state["pod"], "--timeout=45s")
deployment = json.loads(kubectl("get", "deployment", "card-credit-backend", "-o", "json", stdout=subprocess.PIPE).stdout)
if deployment["spec"]["replicas"] != state["replicas"]:
    raise RuntimeError("Deployment changed since inspection")
selector = ",".join(k + "=" + v for k, v in deployment["spec"]["selector"]["matchLabels"].items())
paused = False
finished = False
try:
    paused = True
    kubectl("scale", "deployment/card-credit-backend", "--replicas=0")
    kubectl("wait", "--for=delete", "pod", "-l", selector, "--timeout=45s")
    live = json.loads(kubectl("get", "deployment", "card-credit-backend", "-o", "json", stdout=subprocess.PIPE).stdout)
    if live["spec"]["replicas"] != 0:
        raise RuntimeError("Backend writes were not stopped")
    backup = mongo("backup")
    archive = root / "mongodb.ndjson.gz"
    manifest_file = root / "mongodb.manifest.json"
    download(state["archive"], archive)
    download(state["archive"] + ".manifest.json", manifest_file)
    manifest = json.loads(manifest_file.read_text())
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if digest != manifest["sha256"] or digest != backup["sha256"]:
        raise RuntimeError("Local backup checksum mismatch; no deletion attempted")
    counts = dict.fromkeys(manifest["counts"], 0)
    with gzip.open(archive, "rt", encoding="utf8") as records:
        for line in records:
            row = json.loads(line)
            if row["kind"] == "document":
                counts[row["collection"]] += 1
    if counts != manifest["counts"]:
        raise RuntimeError("Local archive counts mismatch; no deletion attempted")
    print(json.dumps({"localBackupVerified": True, "documents": sum(counts.values()), "sha256": digest}), flush=True)
    report = mongo("reset")
    (root / "reset-result.json").write_text(json.dumps(report, indent=2))
    os.chmod(root / "reset-result.json", 0o600)
    verified = mongo("verify")
    (root / "verified-before-restart.json").write_text(json.dumps(verified, indent=2))
    os.chmod(root / "verified-before-restart.json", 0o600)
    print(json.dumps(report), flush=True)
    finished = True
finally:
    if paused:
        kubectl("scale", "deployment/card-credit-backend", "--replicas=" + str(state["replicas"]))
        kubectl("rollout", "status", "deployment/card-credit-backend", "--timeout=60s")
    if finished:
        after = mongo("inventory")
        (root / "after-restart.json").write_text(json.dumps(after, indent=2))
        os.chmod(root / "after-restart.json", 0o600)
        print(json.dumps({"backendRestored": True, "afterRestartCounts": after["counts"]}), flush=True)
        kubectl("delete", "pod", state["pod"], "--wait=false")
