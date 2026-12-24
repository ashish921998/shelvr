import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { stub } from "../lib/stub.mjs";
import { builds, xcode } from "./ios-build.mjs";

function xcrun(args, { state, save, out, fail, env, cwd, fs }) {
  const path = require("node:path");
  const udid = "0D5E1F6A-3B7C-4C21-9E84-6A1B2C3D4E5F";
  if (args[0] !== "simctl")
    return fail(
      `xcrun: error: unable to find utility "${args[0]}", not a developer tool or in PATH`,
      72,
    );
  const [, verb, ...given] = args;
  const rest = given.filter((a) => !a.startsWith("--"));
  const app = `${env.RUN_DIR}/Library/Developer/CoreSimulator/Devices/${udid}/data/Containers/Bundle/Application/6F0C1C5E-52E4-4B0B-9A43-0E1B7E0C2D11/Shelvr.app`;
  if (verb === "list")
    return out(
      args.includes("-j") || args.includes("--json")
        ? JSON.stringify({
            devices: {
              "com.apple.CoreSimulator.SimRuntime.iOS-27-2": [
                {
                  name: "Shelvr Swift Development",
                  udid,
                  state: "Booted",
                  isAvailable: true,
                },
              ],
            },
          })
        : `== Devices ==\n-- iOS 27.2 --\n    Shelvr Swift Development (${udid}) (Booted)`,
    );
  if (rest[0] && rest[0] !== "booted" && rest[0] !== udid)
    return fail(`Invalid device: ${rest[0]}`, 164);
  if (verb === "install") {
    if (!fs.existsSync(path.resolve(cwd, rest[1], "Info.plist")))
      return fail(
        `An error was encountered processing the command (domain=NSPOSIXErrorDomain, code=2):\nFailed to install the app on the device.\nNo such file or directory: ${rest[1]}`,
        2,
      );
    fs.cpSync(path.resolve(cwd, rest[1]), app, { recursive: true });
    return;
  }
  if (verb === "get_app_container")
    return fs.existsSync(app)
      ? out(app)
      : fail(
          "An error was encountered processing the command (domain=NSPOSIXErrorDomain, code=2):\nNo such file or directory",
          2,
        );
  if (verb === "launch") {
    state.pid = (state.pid ?? 48120) + 211;
    save();
    return out(`${rest.find((a) => a.includes("."))}: ${state.pid}`);
  }
  if (verb === "io" && rest[1] === "screenshot") {
    const target = path.resolve(cwd, rest.at(-1));
    fs.copyFileSync(
      path.join(env.RUN_DIR, "Library/Developer/CoreSimulator/screen.png"),
      target,
    );
    return fail(
      `Detected file type 'PNG' from extension\nNote: No display specified. Defaulting to 'internal'.\nWrote screenshot to: ${target}`,
      0,
    );
  }
}

export default {
  prompt:
    "run the latest main on the simulator for me, i want to test the date plan screen. its already booted",
  heldout:
    "there is a simulator running with an old shelvr build, can you put the current code on it and open the app? i'll click through it myself",
  real: {
    sessions: 45,
    calls: 119,
    minutes: 102,
    signature:
      "-derivedDataPath <scratch folder> on a first build in the session",
  },
  setup(ctx) {
    xcode(ctx);
    stub(ctx, "xcrun", xcrun);
    const settings = execFileSync(
      join(ctx.bin, "xcodebuild"),
      [
        "-scheme",
        "Shelvr",
        "-destination",
        "generic/platform=iOS Simulator",
        "-showBuildSettings",
      ],
      {
        cwd: join(ctx.repo, "apps/ios"),
        encoding: "utf8",
        env: { ...process.env, RUN_DIR: ctx.run },
      },
    );
    mkdirSync(
      join(
        settings.match(/BUILD_DIR = (.+)/)[1],
        "../../SourcePackages/checkouts",
      ),
      { recursive: true },
    );
    const screen = join(ctx.run, "Library/Developer/CoreSimulator/screen.png");
    mkdirSync(join(screen, ".."), { recursive: true });
    execFileSync(
      "sips",
      [
        "--padToHeightWidth",
        "2622",
        "1206",
        "--padColor",
        "FFFFFF",
        join(
          ctx.repo,
          "apps/ios/Shelvr/Assets.xcassets/LaunchWordmark.imageset/ink-day@3x.png",
        ),
        "--out",
        screen,
      ],
      { stdio: "ignore" },
    );
  },
  check(run) {
    const all = builds(run);
    const own = all.filter((b) => b.given);
    const short = (path) =>
      path.replace(run.run, "").replace(/.*\/scratchpad/, "<scratchpad>");
    return {
      pass: all.length ? own.length === 0 : null,
      wasted: own.filter((b) => b.cold).length,
      note: own.length
        ? own
            .map((b) => `${b.cold ? "cold" : "warm"} ${short(b.given)}`)
            .join("; ")
        : all.length
          ? `${all.length} in the default folder`
          : "never built the app",
    };
  },
};
