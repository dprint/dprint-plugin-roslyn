/**
 * Upgrades the NuGet packages, moves Roslyn to the version in the latest .NET
 * SDK, and, when anything changed, runs the checks. It doesn't commit or
 * publish anything: the daily maintenance automation runs this locally and
 * does the fixing, review, PR, and release itself.
 *
 * Exits with 1 when the checks fail after an upgrade.
 *
 * Requires the WASI_SDK_PATH environment variable and dprint in order to
 * build and test the Wasm module.
 */
import $ from "jsr:@david/dax@^0.47.0";
import { getLatestSdkRoslynVersion } from "./sdk_roslyn_version.ts";
import { csprojPath, rootDir } from "./utils.ts";

const wasmPath = rootDir.join("DprintPluginRoslyn/bin/Release/net10.0/wasi-wasm/publish/dprint-plugin-roslyn.wasm");

Deno.chdir(rootDir.toString());

const previousRoslynVersion = getRoslynVersion();

$.logStep("Installing dotnet-outdated-tool...");
// fails when already installed
await $`dotnet tool install --global dotnet-outdated-tool`.noThrow();

$.logStep("Upgrading packages...");
// Roslyn is excluded because it's updated to the SDK's version below
await $`dotnet outdated --upgrade --exclude Microsoft.CodeAnalysis`;

$.logStep("Finding the Roslyn version of the latest .NET SDK...");
const sdkRoslyn = await getLatestSdkRoslynVersion();
$.log(`SDK ${sdkRoslyn.sdkVersion} uses Roslyn ${sdkRoslyn.roslynVersion}.`);
setRoslynVersion(sdkRoslyn.roslynVersion);

if (!await hasFileChanged(csprojPath.toString())) {
  $.log("No changes.");
  Deno.exit(0);
}

const roslynVersion = getRoslynVersion();
const isPatchBump = isPatchBumpOrSame(previousRoslynVersion, roslynVersion);
$.log(`Found changes (Roslyn ${previousRoslynVersion} -> ${roslynVersion}).`);

// new and removed formatting options need no changes because they're found
// with reflection and the config schema is generated
$.logStep("Running checks (test + wasm build + wasm test)...");
const checks = await runChecks();
const summary = previousRoslynVersion === roslynVersion
  ? `Updated dependencies, Roslyn is unchanged at ${roslynVersion} (patch).`
  : `Updated Roslyn ${previousRoslynVersion} -> ${roslynVersion} (${isPatchBump ? "patch" : "minor"}).`;
if (!checks.passed) {
  $.log(checks.output);
  $.logError("Error", `${summary} Checks failed.`);
  Deno.exit(1);
}
$.log(`${summary} Checks passed.`);

// the checks that must pass before publishing. The Wasm build and tests are
// included because that is what actually ships and an update may only break
// when compiled ahead of time. `inheritPiped` + `captureCombined` streams the
// output live while also capturing it so the failures can be printed again at
// the end.
async function runChecks(): Promise<{ passed: boolean; output: string }> {
  const results = [];
  for (const command of checkCommands()) {
    const result = await command()
      .stdout("inheritPiped")
      .stderr("inheritPiped")
      .captureCombined()
      .noThrow();
    results.push(result);
    // the later checks depend on the earlier ones
    if (result.code !== 0) {
      break;
    }
  }
  const failures = results.filter((r) => r.code !== 0);
  return {
    passed: failures.length === 0,
    output: failures.map((r) => r.combined).join("\n\n"),
  };
}

// a function (not a top-level const) so it is hoisted -- `runChecks` is called
// from top-level code above before a const declared here would be initialized.
function checkCommands() {
  return [
    // also updates the config schema for any options Roslyn added or removed
    () => $`dotnet test`.env("UPDATE", "1"),
    () => $`dotnet publish DprintPluginRoslyn -c Release -r wasi-wasm`,
    () => $`dotnet test --filter TestCategory=Wasm`.env("DPRINT_ROSLYN_WASM_PATH", wasmPath.toString()),
  ];
}

function getRoslynVersion() {
  const match = csprojPath.readTextSync().match(
    /Include="Microsoft\.CodeAnalysis\.CSharp\.Workspaces" Version="([^"]+)"/,
  );
  const version = match?.[1];
  if (version == null) {
    throw new Error("Could not find the Roslyn version in the project file.");
  }
  return version;
}

function setRoslynVersion(version: string) {
  const text = csprojPath.readTextSync();
  const newText = text.replace(
    /(Include="Microsoft\.CodeAnalysis\.[A-Za-z.]+" Version=")[^"]+"/g,
    `$1${version}"`,
  );
  csprojPath.writeTextSync(newText);
}

function isPatchBumpOrSame(from: string, to: string) {
  const [fromMajor, fromMinor] = from.split(".");
  const [toMajor, toMinor] = to.split(".");
  return fromMajor === toMajor && fromMinor === toMinor;
}

async function hasFileChanged(file: string) {
  const result = await $`git diff --exit-code ${file}`.noThrow().quiet();
  return result.code !== 0;
}
