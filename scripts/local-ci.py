"""Run only reviewed source checks with act; never execute publication jobs."""
import hashlib
import os
import shlex
import re
from pathlib import Path
import subprocess as sp
import tempfile
import yaml


def output(*args):
    return sp.check_output(args, text=True).strip()


root = Path.cwd()
source = Path(".github/workflows/foundation.yml").read_bytes()
if hashlib.sha256(source).hexdigest() != "39fad28b9eae9de21086240f5c165ede0ca9ba16bc1912a9e4c41c3e8e814063":
    raise SystemExit("Workflow changed: review the local mapping before running host commands")
if output("git", "status", "--porcelain"):
    raise SystemExit("Review and commit changes before host execution")
job = yaml.safe_load(source)["jobs"]["domain-and-thin-jar"]
os.umask(0o077)
Path(".work").mkdir(exist_ok=True)
area = Path(tempfile.mkdtemp(dir=root / ".work", prefix="act-"))
checkout = area / "source"
sp.run(["git", "clone", "-q", "--local", "--no-hardlinks", str(root), str(checkout)], check=True)
if output("git", "-C", checkout, "rev-parse", "HEAD") != output("git", "rev-parse", "HEAD"):
    raise SystemExit("Checkout mismatch")
print("Scope: domain-and-thin-jar only; no release or upload.", area, flush=True)
# Reuse bytes, not an executable from an earlier checkout.
cache = root / ".work/gradle.zip"
if cache.is_file():
    launcher = (checkout / "scripts/gradle.sh").read_text()
    digest = re.search(r"^SHA256=([0-9a-f]{64})$", launcher, re.M)[1]
    tools = checkout / ".work/tools"
    tools.mkdir(parents=True)
    archive = tools / "gradle.zip"
    archive.write_bytes(cache.read_bytes())
    if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
        raise SystemExit("Cached Gradle digest mismatch")
    sp.run(["unzip", "-q", archive, "-d", tools], check=True)
steps = []
for step in job["steps"]:
    if "uses" in step:
        if step["uses"] not in ['actions/checkout@v4', 'actions/setup-java@v4', 'actions/setup-node@v4', 'actions/upload-artifact@v4', 'docker/login-action@v3']:
            raise SystemExit("Unreviewed action: " + step["uses"])
        continue
    if step["name"].startswith("Verify latest branch run concurrency"):
        if yaml.__version__ != "6.0.3":
            raise SystemExit("Install PyYAML==6.0.3")
        step["run"] = "python3 scripts/test-workflow-concurrency.py"
    step["run"] = step["run"].replace("install --with-deps chromium", "install chromium")
    work = checkout / step.pop("working-directory", ".")
    step["run"] = (f"export GITHUB_WORKSPACE={shlex.quote(str(checkout))}\n"
                   f"cd {shlex.quote(str(work))}\n" + step["run"])
    steps.append(step)
job["steps"] = steps
job["runs-on"] = "local-host"
workflow = area / "local.yml"
workflow.write_text(yaml.safe_dump({"name": "local", "on": "push", "jobs": {"domain-and-thin-jar": job}}, sort_keys=False))
sp.run(["act", "push", "-W", workflow, "-P", "local-host=-self-hosted", "--no-cache-server",
        "--secret-file", os.devnull, "--env-file", os.devnull, "--var-file", os.devnull, "--rm"],
       cwd=checkout, check=True, env={k: os.environ[k] for k in ("HOME", "LANG", "PATH") if k in os.environ})
