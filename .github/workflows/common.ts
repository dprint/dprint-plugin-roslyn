// steps shared between the workflows
import type { StepLike } from "npm:gagen@0.10.0";

/** Path to the Wasm module created by `buildWasmCommand`. */
export const wasmPath = "DprintPluginRoslyn/bin/Release/net10.0/wasi-wasm/publish/dprint-plugin-roslyn.wasm";

export const buildWasmCommand = "dotnet publish DprintPluginRoslyn -c Release -r wasi-wasm";

export const testWasmCommand = "dotnet test --filter TestCategory=Wasm";

export const setupDotnetStep: StepLike = {
  uses: "actions/setup-dotnet@v5",
  with: { "dotnet-version": "10.0.x" },
};

const wasiSdkVersion = "29";
const wasiSdkDir = `wasi-sdk-${wasiSdkVersion}.0-x86_64-linux`;

/** Installs what is necessary to build the Wasm module and to test it in dprint. */
export const setupWasmSteps: StepLike[] = [
  {
    name: "Install WASI SDK",
    run: [
      `curl -sSfL https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${wasiSdkVersion}/${wasiSdkDir}.tar.gz | tar xz -C "$RUNNER_TEMP"`,
      `echo "WASI_SDK_PATH=$RUNNER_TEMP/${wasiSdkDir}" >> "$GITHUB_ENV"`,
    ],
  },
  {
    // requires a version of dprint that provides the WASI imports to Wasm plugins
    name: "Install dprint",
    run: [
      "curl -fsSL https://dprint.dev/install.sh | sh",
      `echo "DPRINT_PATH=$HOME/.dprint/bin/dprint" >> "$GITHUB_ENV"`,
    ],
  },
];

export const setupBuildSteps: StepLike[] = [
  { name: "Checkout", uses: "actions/checkout@v6" },
  { uses: "denoland/setup-deno@v2" },
  setupDotnetStep,
  {
    uses: "actions/setup-node@v6",
    with: { "node-version": "24.x" },
  },
];

export const buildAndTestSteps: StepLike[] = [
  { name: "Test", run: "dotnet test" },
  ...setupWasmSteps,
  { name: "Build Wasm", run: buildWasmCommand },
  // adds the outputs of the code examples to the config schema, which also
  // checks that the plugin accepts every property in it
  {
    name: "Generate config schema",
    run: [
      "deno run -A --minimum-dependency-age=0 jsr:@dprint/automation@0.14.4/tasks/publish-schema",
      `${wasmPath} deployment/schema.json --extension cs`,
    ].join(" "),
  },
  {
    name: "Test Wasm",
    env: { DPRINT_ROSLYN_WASM_PATH: `\${{ github.workspace }}/${wasmPath}` },
    run: testWasmCommand,
  },
  {
    name: "Setup and test npm deployment",
    run: [
      "cd deployment/npm",
      "npm install",
      "node setup.js",
      "npm run test",
    ],
  },
];
