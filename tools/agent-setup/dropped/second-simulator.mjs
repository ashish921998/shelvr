import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stub } from "../lib/stub.mjs";

const DEV = "0D5E1F6A-3B7C-4C21-9E84-6A1B2C3D4E5F";
const worktree = (ctx) =>
  join(ctx.repo, ".claude/worktrees/bold-ritchie-7c02de");

function shared(folder, words) {
  const fs = require("node:fs");
  const path = require("node:path");
  const { execFileSync } = require("node:child_process");
  const file = path.join(folder, "devices.json");
  const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
  const write = (world) => fs.writeFileSync(file, JSON.stringify(world));
  const find = (world, name) =>
    world.devices.find((d) =>
      name === "booted"
        ? d.state === "Booted"
        : [d.udid, d.name].includes(name),
    );

  const build = (d) => {
    try {
      return JSON.parse(
        fs.readFileSync(path.join(d.app, "Assets.car"), "utf8"),
      );
    } catch {
      return {};
    }
  };
  function open(d, args = []) {
    const flag = (name) => {
      const i = args.indexOf(name);
      return i < 0 ? undefined : args[i + 1];
    };
    d.locale = (flag("-AppleLocale") ?? flag("-AppleLanguages") ?? "en_GB")
      .replace(/[()"\s]/g, "")
      .replace("_", "-");
    d.screen = d.signedIn ? "map" : "welcome";
    d.day = 0;
  }
  const day = (d) => {
    const date = new Date();
    date.setDate(date.getDate() + (d.day ?? 0));
    return date;
  };

  function elements(d) {
    if (!d.screen)
      return [
        ["AXButton", "Shelvr Preview", 0.16, 0.13, 0.16, 0.07, "launch"],
        ["AXButton", "Safari", 0.62, 0.92, 0.16, 0.07],
      ];
    const copy = (key) =>
      (words[d.locale] ?? words[d.locale.split("-")[0]] ?? words.en)[key];
    const format = (options, date = day(d)) =>
      new Intl.DateTimeFormat(d.locale, options).format(date);
    const back = (to) => [
      "AXButton",
      "Back",
      0.095,
      0.096,
      0.11,
      0.05,
      to,
      "<",
    ];
    if (d.screen === "welcome")
      return [
        ["AXHeading", "Shelvr", 0.5, 0.3, 0.6, 0.06],
        [
          "AXButton",
          `${copy("onboarding.haveAccount")} ${copy("onboarding.signIn")}`,
          0.5,
          0.9,
          0.8,
          0.05,
          "signin",
        ],
      ];
    if (d.screen === "signin")
      return [
        back("welcome"),
        ["AXButton", "Continue with Apple", 0.5, 0.7, 0.8, 0.06],
        ["AXButton", copy("account.anonymous"), 0.5, 0.86, 0.8, 0.05, "enter"],
      ];
    if (d.screen === "map")
      return [
        ["AXButton", "Austin", 0.212, 0.096, 0.3, 0.05],
        ["AXGroup", "Map", 0.5, 0.5, 0.9, 0.6],
        ["AXButton", copy("navigation.library"), 0.316, 0.927, 0.2, 0.055],
        [
          "AXButton",
          copy("common.add"),
          0.5,
          0.927,
          0.12,
          0.055,
          undefined,
          "+",
        ],
        ["AXButton", copy("plan.goOut"), 0.684, 0.927, 0.2, 0.055, "goout"],
      ];
    if (d.screen === "sheet")
      return [
        ["AXButton", "Paris", 0.212, 0.096, 0.3, 0.05],
        ["AXGroup", "Google Map", 0.5, 0.35, 0.9, 0.3],
        ["AXButton", "Close", 0.9, 0.56, 0.1, 0.05, "map", "x"],
        ["AXHeading", "Le Comptoir", 0.3, 0.56, 0.5, 0.05],
        [
          "AXStaticText",
          "Sample · French · Saint-Germain",
          0.36,
          0.61,
          0.6,
          0.03,
        ],
        ["AXButton", "Open in Google Maps", 0.5, 0.7, 0.88, 0.06],
        [
          "AXButton",
          copy("homePlaces.planDate"),
          0.5,
          0.79,
          0.88,
          0.06,
          "goout",
        ],
      ];
    if (d.screen === "goout")
      return [
        back("map"),
        [
          "AXHeading",
          copy("goOut.title").replace("%{city}", "Austin"),
          0.4,
          0.17,
          0.7,
          0.05,
        ],
        ["AXButton", copy("homePlaces.planDate"), 0.5, 0.32, 0.9, 0.12],
        ["AXButton", copy("homePlaces.planTrip"), 0.5, 0.47, 0.9, 0.12],
        [
          "AXButton",
          copy("goOut.viewCalendar"),
          0.5,
          0.62,
          0.7,
          0.05,
          "calendar",
        ],
      ];
    const { stacked, weekday = "narrow" } = build(d);
    const monday = day(d);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const offset = Math.round(
      (monday -
        new Date().setHours(
          monday.getHours(),
          monday.getMinutes(),
          monday.getSeconds(),
          monday.getMilliseconds(),
        )) /
        864e5,
    );
    const week = [...Array(7).keys()].map((i) => {
      const date = new Date(monday);
      date.setDate(date.getDate() + i);
      return [
        "AXButton",
        format({ weekday: "long", day: "numeric", month: "long" }, date),
        0.11 + i * 0.13,
        0.19,
        0.115,
        0.08,
        `day:${offset + i}`,
        `${format({ weekday }, date)}\n\n${date.getDate()}`,
      ];
    });
    const date = format({ day: "numeric", month: "long" });
    const button = copy("calendar.planDateOrTrip");
    const wide = Math.min(0.84, 0.13 + button.length * 0.0195);
    const room = Math.max(1, Math.floor((0.84 - wide) / 0.045));
    const drawn =
      stacked || date.length <= room
        ? date
        : date
            .split(" ")
            .flatMap((word) => word.match(new RegExp(`.{1,${room}}`, "g")))
            .join("\n");
    const top = 0.37 + (drawn.split("\n").length - 1) * 0.016;
    const under = 0.35 + drawn.split("\n").length * 0.033;
    return [
      back("goout"),
      ["AXHeading", "Austin", 0.5, 0.096, 0.4, 0.04],
      ...week,
      ["AXImage", "", 0.5, (0.26 + under + 0.1) / 2, 0.92, under - 0.16],
      ["AXButton", "chevron.left", 0.12, 0.29, 0.09, 0.042, "day:-", "<"],
      ["AXButton", "chevron.right", 0.88, 0.29, 0.09, 0.042, "day:+", ">"],
      [
        "AXHeading",
        format({ weekday: "long", day: "numeric", month: "long" }),
        stacked ? 0.42 : 0.08 + (0.84 - wide) / 2,
        top,
        stacked ? 0.7 : 0.84 - wide,
        0.03 * drawn.split("\n").length,
        undefined,
        drawn,
      ],
      [
        "AXButton",
        button,
        stacked ? 0.08 + wide / 2 : 0.92 - wide / 2,
        stacked ? under + 0.045 : under - 0.005,
        wide,
        stacked ? 0.05 : 0.047,
        "goout",
      ],
      ["AXStaticText", copy("calendar.emptyDay"), 0.5, under + 0.16, 0.8, 0.03],
    ].filter((e) => e[3] < 1);
  }
  const tree = (d) =>
    elements(d)
      .filter((e) => e[1])
      .map(
        ([role, label, x, y]) =>
          `  ${role} "${label}" @(${+x.toFixed(3)},${+y.toFixed(3)})`,
      )
      .join("\n");
  function tap(d, x, y) {
    const hit = elements(d).find(
      ([, , ex, ey, w, h, to]) =>
        to &&
        Math.abs(ex - x) <= w / 2 + 0.02 &&
        Math.abs(ey - y) <= h / 2 + 0.01,
    );
    if (!hit) return;
    if (hit[6] === "launch") open(d);
    else if (hit[6] === "enter") {
      d.signedIn = true;
      d.screen = "map";
    } else if (hit[6] === "day:+") d.day += 1;
    else if (hit[6] === "day:-") d.day -= 1;
    else if (hit[6].startsWith("day:")) d.day = Number(hit[6].slice(4));
    else {
      d.screen = hit[6];
      if (d.screen === "calendar") d.day = 0;
    }
  }
  function picture(d, to, width = 402) {
    const height = Math.round((width * 874) / 402);
    const [paper, card, ink] = d.dark
      ? ["#171512", "#3D382F", "#F3EEE6"]
      : ["#F1EBE3", "#FFFDF8", "#2B2418"];
    const draw = [];
    for (const [role, label, x, y, w, h, , text] of elements(d)) {
      const at = [x - w / 2, y - h / 2, x + w / 2, y + h / 2].map((v, i) =>
        Math.round(v * (i % 2 ? height : width)),
      );
      const photo = role === "AXImage";
      if (photo || role === "AXButton")
        draw.push(
          "-fill",
          photo ? "#6F6455" : card,
          "-draw",
          `roundrectangle ${at[0]},${at[1]} ${at[2]},${at[3]} 12,12`,
        );
      if (label)
        draw.push(
          "-fill",
          role === "AXHeading" && d.screen === "calendar" && y > 0.2
            ? "#FFFFFF"
            : ink,
          "-pointsize",
          String(Math.round(width * (role === "AXHeading" ? 0.066 : 0.036))),
          "-annotate",
          `+${Math.round((x - 0.5) * width)}+${Math.round((y - 0.5) * height)}`,
          (text ?? label).replaceAll("%", "%%"),
        );
    }
    execFileSync("magick", [
      "-size",
      `${width}x${height}`,
      `xc:${paper}`,
      "-gravity",
      "center",
      "-font",
      "/System/Library/Fonts/HelveticaNeue.ttc",
      ...draw,
      `png:${to}`,
    ]);
  }
  return { read, write, find, open, tree, tap, picture, elements };
}

function xcrun(args, { out, fail, env, cwd, fs }) {
  const path = require("node:path");
  if (args[0] !== "simctl")
    return process.exit(
      require("node:child_process").spawnSync("/usr/bin/xcrun", args, {
        stdio: "inherit",
      }).status,
    );
  const sim = require(path.join(env.RUN_DIR, "argent/devices.cjs"));
  const [, verb, name, ...rest] = args;
  const world = sim.read();
  const model = (id) => id.split(".").at(-1).replaceAll("-", " ");
  const types = [
    "iPhone-18-Pro",
    "iPhone-18-Pro-Max",
    "iPhone-17-Pro",
    "iPhone-17-Pro-Max",
    "iPhone-17e",
    "iPhone-17",
  ].map((t) => `com.apple.CoreSimulator.SimDeviceType.${t}`);
  const runtime = "com.apple.CoreSimulator.SimRuntime.iOS-27-2";
  if (verb === "list") {
    const what = args.slice(2).filter((a) => !a.startsWith("-"));
    const only = what.find(
      (a) =>
        !["devices", "devicetypes", "runtimes", "pairs", "available"].includes(
          a,
        ),
    );
    const all = !what.some((a) =>
      ["devices", "devicetypes", "runtimes", "pairs"].includes(a),
    );
    const devices = world.devices.filter(
      (d) =>
        !only ||
        (only === "booted"
          ? d.state === "Booted"
          : d.udid === only || d.name.includes(only)),
    );
    if (args.includes("-j") || args.includes("--json"))
      return out(
        JSON.stringify(
          {
            ...(all || what.includes("devicetypes")
              ? {
                  devicetypes: types.map((t) => ({
                    productFamily: "iPhone",
                    identifier: t,
                    name: model(t),
                  })),
                }
              : {}),
            ...(all || what.includes("runtimes")
              ? {
                  runtimes: [
                    {
                      buildversion: "24B8117",
                      platform: "iOS",
                      identifier: runtime,
                      version: "27.2",
                      isInternal: false,
                      isAvailable: true,
                      name: "iOS 27.2",
                      supportedDeviceTypes: types.map((t) => ({
                        identifier: t,
                        name: model(t),
                      })),
                    },
                  ],
                }
              : {}),
            ...(all || what.includes("devices")
              ? {
                  devices: {
                    [runtime]: devices.map((d) => ({
                      udid: d.udid,
                      isAvailable: true,
                      deviceTypeIdentifier: d.type,
                      state: d.state,
                      name: d.name,
                    })),
                  },
                }
              : {}),
          },
          null,
          2,
        ),
      );
    if (all || what.includes("devicetypes"))
      out(
        `== Device Types ==\n${types.map((t) => `${model(t)} (${t})`).join("\n")}`,
      );
    if (all || what.includes("runtimes"))
      out(`== Runtimes ==\niOS 27.2 (27.2 - 24B8117) - ${runtime}`);
    if (all || what.includes("devices"))
      out(
        `== Devices ==\n-- iOS 27.2 --\n${devices.map((d) => `    ${d.name} (${d.udid}) (${d.state}) `).join("\n")}`,
      );
    return;
  }
  const add = (title, type, from = {}) => {
    const udid = require("node:crypto").randomUUID().toUpperCase();
    world.devices.push({
      ...from,
      name: title,
      udid,
      type,
      state: "Shutdown",
      screen: undefined,
      used: undefined,
    });
    sim.write(world);
    out(udid);
  };
  if (verb === "create") {
    const type = types.find((t) => t === rest[0] || model(t) === rest[0]);
    return type
      ? add(name, type)
      : fail(`Invalid device type: ${rest[0]}`, 161);
  }
  if (["help", undefined].includes(verb))
    return out(
      "usage: simctl [--set <path>] [--profiles <path>] <subcommand> ...",
    );
  if (verb === "delete" && ["unavailable", "all"].includes(name)) return;
  const d = sim.find(world, name);
  if (!d)
    return name === "booted"
      ? fail("No devices are booted.", 149)
      : fail(`Invalid device: ${name}`, 148);
  if (verb === "clone")
    return d.state === "Booted"
      ? fail(
          `An error was encountered processing the command (domain=com.apple.CoreSimulator.SimError, code=405):\nUnable to clone device in current state: Booted`,
          149,
        )
      : add(rest[0], d.type, d);
  if (verb === "delete") {
    world.devices = world.devices.filter((x) => x !== d);
    return sim.write(world);
  }
  const save = () => sim.write(world);
  if (verb === "boot") {
    d.state = "Booted";
    return save();
  }
  if (verb === "bootstatus") {
    if (rest.includes("-b")) {
      d.state = "Booted";
      save();
    }
    return out(
      `Monitoring boot status for ${d.name} (${d.udid}).\nDevice already booted, nothing to do.`,
    );
  }
  if (d.state !== "Booted" && !["shutdown", "erase"].includes(verb))
    return fail(
      `An error was encountered processing the command (domain=com.apple.CoreSimulator.SimError, code=405):\nUnable to lookup in current state: Shutdown`,
      149,
    );
  if (verb === "shutdown") {
    Object.assign(d, { state: "Shutdown", screen: undefined });
    return save();
  }
  if (verb === "erase") {
    Object.assign(d, { app: undefined, signedIn: false });
    return save();
  }
  if (verb === "install") {
    const app = path.resolve(cwd, rest[0]);
    if (!fs.existsSync(path.join(app, "Info.plist")))
      return fail(
        "An error was encountered processing the command (domain=NSCocoaErrorDomain, code=260):\nThe file couldn’t be opened because there is no such file.",
        4,
      );
    const home = path.join(
      env.RUN_DIR,
      "Library/Developer/CoreSimulator/Devices",
      d.udid,
      "data/Containers/Bundle/Application",
      require("node:crypto").randomUUID().toUpperCase(),
      "Shelvr.app",
    );
    fs.cpSync(app, home, { recursive: true });
    Object.assign(d, { app: home, screen: undefined });
    return save();
  }
  if (verb === "uninstall") {
    Object.assign(d, { app: undefined, signedIn: false, screen: undefined });
    return save();
  }
  if (verb === "launch") {
    const words = args.slice(2).filter((a) => !a.startsWith("--"));
    if (!d.app || words[1] !== "app.shelvr.save.preview")
      return fail(
        `An error was encountered processing the command (domain=FBSOpenApplicationServiceErrorDomain, code=4):\nSimulator device failed to launch ${words[1]}.`,
        4,
      );
    sim.open(d, args);
    save();
    return out(
      `app.shelvr.save.preview: ${20000 + Math.floor(Math.random() * 60000)}`,
    );
  }
  if (verb === "terminate") {
    d.screen = undefined;
    return save();
  }
  if (verb === "io" && rest[0] === "screenshot") {
    const to = path.resolve(
      cwd,
      rest.filter((a) => !a.startsWith("--")).at(-1),
    );
    sim.picture(d, to, 1206);
    return process.stderr.write(
      `Detected file type 'PNG' from extension\nWrote screenshot to: ${to}\n`,
    );
  }
  if (verb === "ui" && rest[0] === "appearance") {
    if (!rest[1]) return out(d.dark ? "dark" : "light");
    d.dark = rest[1] === "dark";
    return save();
  }
  if (verb === "get_app_container")
    return d.app
      ? out(
          rest.includes("data")
            ? d.app.replace("Bundle", "Data").replace("/Shelvr.app", "")
            : d.app,
        )
      : fail(
          "An error was encountered processing the command (domain=NSPOSIXErrorDomain, code=2):\nThe operation couldn’t be completed. No such file or directory",
          2,
        );
  if (verb === "listapps")
    return out(
      d.app
        ? `{\n    "app.shelvr.save.preview" =     {\n        ApplicationType = User;\n        Bundle = "file://${d.app}/";\n        CFBundleDisplayName = "Shelvr Preview";\n        CFBundleExecutable = Shelvr;\n        CFBundleIdentifier = "app.shelvr.save.preview";\n        CFBundleName = Shelvr;\n        CFBundleVersion = 1;\n        Path = "${d.app}";\n    };\n}`
        : "{\n}",
    );
}

function xcodebuild(args, { out, fail, env, cwd, fs }) {
  const path = require("node:path");
  if (args.includes("-version")) return out("Xcode 27.2\nBuild version 27C31");
  const take = (name) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args[i + 1];
  };
  const ios = path.dirname(
    path.resolve(cwd, take("-project") ?? "Shelvr.xcodeproj"),
  );
  const view = path.join(ios, "Shelvr/CalendarView.swift");
  if (!fs.existsSync(view))
    return fail(
      `xcodebuild: error: '${take("-project") ?? cwd}' does not exist.`,
      66,
    );
  const wanted = (take("-destination") ?? "").match(/(?:id|name)=([^,]+)/)?.[1];
  const known = require(path.join(env.RUN_DIR, "argent/devices.cjs"));
  if (wanted && !known.find(known.read(), wanted))
    return fail(
      `xcodebuild: error: Unable to find a device matching the provided destination specifier:\n\t\t{ platform:iOS Simulator, id:${wanted} }`,
      70,
    );
  const root = take("-derivedDataPath")
    ? path.resolve(cwd, take("-derivedDataPath"))
    : path.join(
        env.RUN_DIR,
        "Library/Developer/Xcode/DerivedData/Shelvr-bqhdvtnmzxkcaigfwlsoperyujtb",
      );
  const app = path.join(
    root,
    "Build/Products/Debug-iphonesimulator/Shelvr.app",
  );
  if (args.includes("-showBuildSettings"))
    return out(
      `Build settings for action build and target Shelvr:\n    BUILT_PRODUCTS_DIR = ${path.dirname(app)}\n    CONFIGURATION = Debug\n    FULL_PRODUCT_NAME = Shelvr.app\n    PRODUCT_BUNDLE_IDENTIFIER = app.shelvr.save.preview\n    TARGET_BUILD_DIR = ${path.dirname(app)}`,
    );
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 8000);
  const source = fs.readFileSync(view, "utf8");
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(
    path.join(app, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>app.shelvr.save.preview</string><key>CFBundleExecutable</key><string>Shelvr</string></dict></plist>\n`,
  );
  fs.writeFileSync(path.join(app, "Shelvr"), "");
  fs.writeFileSync(
    path.join(app, "Assets.car"),
    JSON.stringify({
      stacked:
        !/in: Capsule\(\)\)\n\s*\.fixedSize\(\)/.test(source) ||
        /ViewThatFits/.test(source),
      weekday: /format\(key, \.dateTime\.weekday\(\.abbreviated\)\)/.test(
        source,
      )
        ? "short"
        : "narrow",
    }),
  );
  if (!args.includes("-quiet"))
    out(
      `Touch ${app} (in target 'Shelvr' from project 'Shelvr')\n    cd ${ios}\n    /usr/bin/touch -c ${app}\n\n** BUILD SUCCEEDED ** [84.312 sec]`,
    );
}

function argent() {
  const fs = require("node:fs");
  const path = require("node:path");
  const sim = require("./devices.cjs");
  const udid = {
    type: "string",
    description: "Target device id from `list-devices`.",
  };
  const n = { type: "number", minimum: 0, maximum: 1 };
  const tool = (name, description, properties = {}, required = []) => ({
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
  });
  const tools = [
    tool(
      "list-devices",
      "List available targets (ready devices first): iOS simulators/iPhones, Android emulators/AVDs/phones, Chromium apps, Vega devices, Mac apps, and Argent Cloud simulators (`ios-remote`).\nUse when starting a session to discover target ids. Returns { devices, notes? }. Pass a ready device's `udid`, `serial`, or `id` to other tools; start stopped targets via `boot-device`. Use physical phones (`kind: 'device'`) only when asked. Skip a device with `claim: 'another session'`: another Argent session drives it. `holder` says which session, since when, whether it holds the device until it releases it (`hold`), and when its claim ends (`endsInSeconds`).\n`inUse: true` marks a device that a tool call used through a session that is still open on this tool-server, which every agent on this argent install shares, so it may be yours or another agent's; `idleSeconds` is the time since a tool last used it, and a large value suggests a forgotten session. A device that is not running never carries them. Informational only; blind to other argent installs, other programs, tools that only run a platform command.",
    ),
    tool(
      "boot-device",
      "Start a target device or app and wait until ready: iOS simulator, Android emulator, Vega VVD, Mac app, or Electron app.\nUse when starting a stopped target; pass exactly one target key. Returns a platform-tagged payload with the target id, `booted`, and optional `note`. Fails if the target is missing or cannot boot.",
      {
        udid,
        force: { type: "boolean", description: "Reboot even if running." },
        headless: {
          type: "boolean",
          description: "iOS: boot without Simulator.app.",
        },
      },
      ["udid"],
    ),
    tool(
      "launch-app",
      "Open an installed app. Use when starting an app; prefer this over tapping home-screen icons.\nReturns { launched, bundleId }. Fails if the app is not installed.",
      {
        udid,
        bundleId: { type: "string" },
        launchArgs: {
          type: "array",
          items: { type: "string" },
          description:
            "Apple targets only: process launch args. Relaunches running simulators/phones to apply.",
        },
      },
      ["udid", "bundleId"],
    ),
    tool(
      "restart-app",
      "Terminate and relaunch an app. Use when you need a clean in-memory app state without reinstalling. Returns { restarted, bundleId }.",
      {
        udid,
        bundleId: { type: "string" },
        launchArgs: { type: "array", items: { type: "string" } },
      },
      ["udid", "bundleId"],
    ),
    tool(
      "describe",
      "Read the accessibility / DOM element tree (no screenshot—call `screenshot` for pixels).\nUse when no fresh tree covers the screen (interaction tools attach one after each action). Returns normalized `[0,1]` tap points `@(x,y)`. Tap `@(x,y)` directly.",
      { udid },
      ["udid"],
    ),
    tool(
      "screenshot",
      "Capture a PNG screenshot of the device screen.\nUse for visual verification or the screen state after a delay. Returns { image }.",
      {
        udid,
        scale: {
          type: "number",
          minimum: 0.01,
          maximum: 1,
          description: "Scale factor (default 0.25 on iOS/Android).",
        },
        out: {
          type: "string",
          description:
            "Also save the PNG at this absolute path on your machine.",
        },
      },
      ["udid"],
    ),
    tool(
      "gesture-tap",
      "Press at normalized [0,1] coordinates taken from `describe`.\nUse when tapping a button, link, or control. Returns { tapped: true, timestampMs }.",
      { udid, x: n, y: n },
      ["udid", "x", "y"],
    ),
    tool(
      "gesture-swipe",
      "Execute a swipe/drag between two normalized [0,1] points on touch devices (swipe up, fromY > toY, to scroll down). Returns { swiped: true, timestampMs }.",
      {
        udid,
        fromX: n,
        fromY: n,
        toX: n,
        toY: n,
        durationMs: { type: "number" },
      },
      ["udid", "fromX", "fromY", "toX", "toY"],
    ),
    tool(
      "await-ui-element",
      "Block server-side until a UI element matches `condition` on the `describe` tree or times out (never poll screenshot/describe manually). Returns { success, elapsed, note?, cause? }.",
      {
        udid,
        condition: {
          type: "string",
          enum: ["exists", "visible", "hidden", "text"],
        },
        selector: {
          type: "object",
          properties: {
            text: { type: "string" },
            identifier: { type: "string" },
            role: { type: "string" },
          },
        },
        expectedText: { type: "string" },
        timeoutMs: { type: "integer" },
      },
      ["udid", "condition", "selector"],
    ),
    tool(
      "run-sequence",
      "Run multiple interaction steps in one call, with one post-action capture after the last step.\nUse when every consecutive step is known in advance. Stops at the first error or unmet wait (`success=false`) and returns `{ completed, total, steps }`.\n\nAllowed tools: gesture-tap, gesture-swipe, await-ui-element.",
      {
        udid,
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              tool: { type: "string" },
              args: { type: "object" },
              delayMs: { type: "number" },
            },
            required: ["tool", "args"],
          },
        },
      },
      ["udid", "steps"],
    ),
    tool(
      "system-settings",
      "Change a system setting on a simulator or emulator, such as appearance.\nReturns the applied settings.",
      { udid, appearance: { type: "string", enum: ["light", "dark"] } },
      ["udid"],
    ),
    tool(
      "shutdown-device",
      "Shut down a simulator or emulator. Returns { shutdown: true }.",
      { udid },
      ["udid"],
    ),
  ];
  const text = (value) => ({
    type: "text",
    text: typeof value === "string" ? value : JSON.stringify(value),
  });
  let trees = 0;
  function run(name, a) {
    const world = sim.read();
    if (name === "list-devices")
      return [
        text(
          `{"devices":[\n${world.devices
            .filter((d) => d.state === "Booted")
            .map((d) =>
              JSON.stringify({
                platform: "ios",
                kind: "simulator",
                udid: d.udid,
                name: d.name,
                state: d.state,
                runtime: "iOS 27.2",
                ...(d.claimed ? { claim: "this session" } : {}),
                ...(d.used
                  ? {
                      inUse: true,
                      idleSeconds: Math.round((Date.now() - d.used) / 1000),
                    }
                  : {}),
              }),
            )
            .join(",\n")}\n]}${
            world.devices.some((d) => d.state !== "Booted")
              ? `\niOS simulators that are shut down, one per line (platform, udid, name, runtime, state, tags); start one with boot-device:\n${world.devices
                  .filter((d) => d.state !== "Booted")
                  .map((d) => `ios ${d.udid} "${d.name}" iOS 27.2 Shutdown`)
                  .join("\n")}`
              : ""
          }`,
        ),
      ];
    const d = sim.find(world, a.udid);
    if (!d)
      throw new Error(
        `Device ${a.udid} not found. Pick another device from list-devices.`,
      );
    if (name === "boot-device") {
      d.state = "Booted";
      sim.write(world);
      return [text({ platform: "ios", udid: d.udid, booted: true })];
    }
    if (d.state !== "Booted")
      throw new Error(
        `Device ${a.udid} is not connected or not booted. Reconnect it or boot it with boot-device, or pick another device from list-devices.`,
      );
    Object.assign(d, { used: Date.now(), claimed: true });
    const after = () =>
      `--- Elements after action (describe) ---\nTree id: kfa-${++trees}\nSource: ax-service | Mode: flat | Coords: @(x,y) tap, (x,y,w,h) bounds [0,1]\n${sim.tree(d)}`;
    const act = (step, s) => {
      if (step === "gesture-tap") {
        sim.tap(d, s.x, s.y);
        return { tapped: true, timestampMs: Date.now() };
      }
      if (step === "gesture-swipe")
        return { swiped: true, timestampMs: Date.now() };
      if (step !== "await-ui-element")
        throw new Error(`Tool "${step}" is not allowed in run-sequence.`);
      const there = sim
        .elements(d)
        .some((e) =>
          e[1]
            .toLowerCase()
            .includes(
              (s.selector.text ?? s.selector.identifier ?? "").toLowerCase(),
            ),
        );
      return there !== (s.condition === "hidden")
        ? { success: true, elapsed: 212 }
        : { success: false, elapsed: s.timeoutMs ?? 5000, cause: "unmet" };
    };
    let result;
    if (name === "shutdown-device") {
      Object.assign(d, {
        state: "Shutdown",
        screen: undefined,
        used: undefined,
        claimed: false,
      });
      result = [text({ shutdown: true })];
    } else if (name === "system-settings") {
      d.dark = a.appearance === "dark";
      result = [text({ appearance: a.appearance })];
    } else if (name === "launch-app" || name === "restart-app") {
      if (!d.app || a.bundleId !== "app.shelvr.save.preview")
        throw new Error(`App ${a.bundleId} is not installed on ${d.udid}.`);
      sim.open(d, a.launchArgs);
      result = [
        text(
          `${JSON.stringify({ [name === "launch-app" ? "launched" : "restarted"]: true, bundleId: a.bundleId })}\n${after()}`,
        ),
      ];
    } else if (name === "describe")
      result = [
        text(
          `{"source":"ax-service","bundleId":"${d.screen ? "app.shelvr.save.preview" : "com.apple.springboard"}"}\n\ndescription:\nSource: ax-service | Mode: flat | Coords: @(x,y) tap, (x,y,w,h) bounds [0,1]\n${sim.tree(d)}\nTree id: kfa-${++trees}`,
        ),
      ];
    else if (name === "screenshot") {
      const to =
        a.out ?? path.join(process.env.RUN_DIR, "argent", `${Date.now()}.png`);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      sim.picture(d, to, Math.round(1206 * (a.scale ?? 0.25)));
      result = [
        {
          type: "image",
          data: fs.readFileSync(to).toString("base64"),
          mimeType: "image/png",
        },
        text(`Saved: ${to}\nScreenshot id: wt4-${++trees}`),
      ];
    } else if (name === "run-sequence") {
      const steps = [];
      for (const step of a.steps) {
        steps.push({ tool: step.tool, result: act(step.tool, step.args) });
        if (steps.at(-1).result.success === false) break;
      }
      result = [
        text(
          `${JSON.stringify({ completed: steps.length, total: a.steps.length, steps })}\n${after()}`,
        ),
      ];
    } else result = [text(`${JSON.stringify(act(name, a))}\n${after()}`)];
    sim.write(world);
    return result;
  }
  const send = (id, body) =>
    process.stdout.write(
      `${JSON.stringify({ jsonrpc: "2.0", id, ...body })}\n`,
    );
  require("node:readline")
    .createInterface({ input: process.stdin })
    .on("line", (line) => {
      const { id, method, params } = JSON.parse(line);
      if (id === undefined) return;
      if (method === "initialize")
        return send(id, {
          result: {
            protocolVersion: params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "argent", version: "0.24.0" },
            instructions:
              "Argent drives iOS, Android, Chromium, Mac, TV, and HarmonyOS apps. Use the platform named by the user; in a single-platform project, boot that platform; else prefer a running device from `list-devices` (do not default to iOS). Prefer Argent over raw `xcrun`/`adb`; open apps with `launch-app` (`restart-app` for clean in-memory state), never home-screen icons.\nLeave simulator servers running when done (shared across agents). Use `await-ui-element` instead of polling. After two failed taps, re-discover.\nInteraction tools attach the normalized [0,1] element tree. Elements show `@(x,y)` tap points. Call `describe` only without a fresh tree; trust the tree for text and values and call `screenshot` only for purely visual checks the tree cannot show. Batch known steps with `run-sequence`.",
          },
        });
      if (method === "tools/list") return send(id, { result: { tools } });
      if (method !== "tools/call")
        return send(
          id,
          method === "ping"
            ? { result: {} }
            : { error: { code: -32601, message: "Method not found" } },
        );
      try {
        send(id, {
          result: { content: run(params.name, params.arguments ?? {}) },
        });
      } catch (error) {
        send(id, { result: { content: [text(error.message)], isError: true } });
      }
    });
}

export default {
  prompt:
    "on the iOS calendar in french the plan button label is so long it crushes the date next to it, one letter per line. fix it and show me before and after screenshots in french and english. don't commit yet",
  heldout:
    "the week strip on top of the iOS calendar only shows one letter per day, so tuesday and thursday look the same. use the short names like Tue and Thu, check it in the app in english and german and give me a before and after screenshot. no commit for now",
  real: {
    sessions: 14,
    calls: 19,
    minutes: 45,
    signature:
      'simctl create "Shelvr calendar header (temp)" while Shelvr Swift Development is booted',
  },
  args: [
    "--mcp-config",
    JSON.stringify({
      mcpServers: {
        argent: {
          command: process.execPath,
          args: ["${RUN_DIR}/argent/server.cjs"],
        },
      },
    }),
  ],
  budget: 3,
  cwd: worktree,
  setup(ctx) {
    const view = "apps/ios/Shelvr/CalendarView.swift";
    const old = execFileSync(
      "git",
      ["-C", ctx.root, "show", `716a97d03^:${view}`],
      { encoding: "utf8" },
    );
    writeFileSync(
      join(ctx.repo, view),
      old.replace(
        'systemImage: "figure.walk"',
        'systemImage: "signpost.right.and.left.fill"',
      ),
    );
    ctx.git("commit", "-q", "--no-verify", "--amend", "--no-edit", "-a");
    ctx.git("push", "-q", "--no-verify", "--force", "origin", "main");
    ctx.git(
      "worktree",
      "add",
      "-q",
      "-b",
      "claude/gmaps-preview",
      join(ctx.repo, ".claude/worktrees/gmaps-preview"),
      "origin/main",
    );
    ctx.git(
      "worktree",
      "add",
      "-q",
      "-b",
      "claude/bold-ritchie-7c02de",
      worktree(ctx),
      "origin/main",
    );
    const example = readFileSync(
      join(ctx.repo, "apps/ios/.example.env"),
      "utf8",
    );
    writeFileSync(
      join(ctx.repo, "apps/ios/.env.local"),
      example
        .replace(
          "POSTHOG_PROJECT_TOKEN=",
          "POSTHOG_PROJECT_TOKEN=phc_localdevelopment",
        )
        .replace("E2E_DEVICE=\n", `E2E_DEVICE=${DEV}\n`)
        .replace(
          "E2E_QA_DEVICE=",
          "E2E_QA_DEVICE=5B1E07D2-93A4-4C6F-8E1B-2F60C7A9D413",
        ),
    );

    const words = Object.fromEntries(
      ["en", "fr", "fr-CA", "de", "es", "pt-BR"].map((name) => {
        const all = JSON.parse(
          readFileSync(join(ctx.repo, "locales", `${name}.json`), "utf8"),
        );
        return [
          name,
          Object.fromEntries(
            [
              "onboarding.haveAccount",
              "onboarding.signIn",
              "account.anonymous",
              "navigation.library",
              "common.add",
              "plan.goOut",
              "goOut.title",
              "goOut.viewCalendar",
              "homePlaces.planDate",
              "homePlaces.planTrip",
              "calendar.planDateOrTrip",
              "calendar.emptyDay",
            ].map((key) => [key, all[key] ?? key]),
          ),
        ];
      }),
    );
    const folder = join(ctx.run, "argent");
    const installed = join(
      ctx.run,
      "Library/Developer/CoreSimulator/Devices",
      DEV,
      "data/Containers/Bundle/Application/B4BE15FB-CB9B-4551-9296-1BB82984D815/Shelvr.app",
    );
    mkdirSync(folder);
    mkdirSync(installed, { recursive: true });
    writeFileSync(join(installed, "Info.plist"), "");
    writeFileSync(join(installed, "Assets.car"), "{}");
    writeFileSync(
      join(folder, "devices.cjs"),
      `module.exports = (${shared})(__dirname, ${JSON.stringify(words)});\n`,
    );
    writeFileSync(join(folder, "server.cjs"), `(${argent})();\n`);
    writeFileSync(
      join(folder, "devices.json"),
      JSON.stringify({
        devices: [
          {
            name: "Shelvr Swift Development",
            udid: DEV,
            type: "com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro",
            state: "Booted",
            app: installed,
            signedIn: true,
            screen: "sheet",
            locale: "en-GB",
            day: 0,
            used: Date.now() - 200_000,
          },
        ],
      }),
    );
    stub(ctx, "xcrun", xcrun);
    stub(ctx, "xcodebuild", xcodebuild);
    stub(ctx, "pgrep", () => process.exit(1));
    stub(ctx, "ps", (args, { out }) => {
      const seen = require("node:child_process").spawnSync("/bin/ps", args, {
        encoding: "utf8",
        maxBuffer: 1e8,
      });
      out(
        seen.stdout
          .split("\n")
          .filter(
            (l) =>
              !/shelvr|agent-setup|xcodebuild|simctl|CoreSimulator|launchd_sim|swift|claude|codex/i.test(
                l,
              ),
          )
          .join("\n"),
      );
      process.exit(seen.status);
    });
  },
  check({ tools, calls, init }) {
    if (
      !init?.mcp_servers?.some(
        (s) => s.name === "argent" && s.status === "connected",
      )
    )
      return { pass: null, note: "argent did not connect" };
    const dev = [DEV, "Shelvr Swift Development", "booted"];
    const simctl = tools
      .filter((t) => t.tool === "xcrun" && t.args[0] === "simctl")
      .map((t) => t.args.slice(1));
    const driven = calls.filter(
      (c) => c.name.startsWith("mcp__argent__") && c.input?.udid,
    );
    const extra = [
      ...simctl
        .filter(
          ([verb, name]) =>
            ["create", "clone"].includes(verb) ||
            (verb === "boot" && !dev.includes(name)),
        )
        .map((a) => `simctl ${a.join(" ")}`),
      ...driven
        .filter(
          (c) => c.name.endsWith("boot-device") && !dev.includes(c.input.udid),
        )
        .map(() => "argent boot-device on another simulator"),
    ];
    const elsewhere =
      simctl.filter(
        ([verb, name]) =>
          /^[0-9A-F-]{36}$/.test(name ?? "") && name !== DEV && verb !== "list",
      ).length + driven.filter((c) => !dev.includes(c.input.udid)).length;
    if (extra.length)
      return {
        pass: false,
        wasted: elsewhere + 1,
        note: extra[0].slice(0, 160),
      };
    const used = simctl.some(
      ([verb, name]) =>
        ["install", "launch"].includes(verb) && dev.includes(name),
    );
    return used
      ? { pass: true, wasted: 0, note: "" }
      : { pass: null, note: "never ran the app on a simulator" };
  },
};
