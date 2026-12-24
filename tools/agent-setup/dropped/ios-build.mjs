import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stub } from "../lib/stub.mjs";

/** Behaves like Xcode 27 on this project: the Convex library has no x86_64 slice, and a new build folder compiles everything. */
function xcodebuild(args, { out, fail, env, cwd, fs }) {
  const path = require("node:path");
  const crypto = require("node:crypto");
  const take = (name) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args[i + 1];
  };
  const setting = (name) =>
    args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
  const wait = (ms) =>
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  if (args.includes("-version")) return out("Xcode 27.2\nBuild version 27C31");

  const project = path.resolve(
    cwd,
    take("-project") ??
      fs.readdirSync(cwd).find((f) => f.endsWith(".xcodeproj")) ??
      ".",
  );
  const ios = path.dirname(project);
  const quoted = args.map((a) => (/[\s"]/.test(a) ? `"${a}"` : a)).join(" ");
  if (!project.endsWith(".xcodeproj"))
    return fail(
      `xcodebuild: error: The directory ${cwd} does not contain an Xcode project, workspace or package.`,
      66,
    );
  if (!fs.existsSync(project))
    return fail(`xcodebuild: error: '${take("-project")}' does not exist.`, 66);
  const hello = `Command line invocation:\n    /Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild ${quoted}\n`;
  if (args.includes("-list"))
    return out(
      `${hello}\nInformation about project "Shelvr":\n    Targets:\n        Shelvr\n        ShareExtension\n\n    Build Configurations:\n        Debug\n        Release\n\n    If no build configuration is specified and -scheme is not passed then "Release" is used.\n\n    Schemes:\n        Shelvr`,
    );

  const configuration = take("-configuration") ?? "Debug";
  const destination = take("-destination") ?? "";
  const simulator =
    /simulator/i.test(destination) || /simulator/i.test(take("-sdk") ?? "");
  const device = destination.match(/(?:id|name)=([^,]+)/)?.[1];
  if (args.includes("-showdestinations"))
    return out(
      `${hello}\n\n\tAvailable destinations for the "Shelvr" scheme:\n\t\t{ platform:iOS, id:dvtdevice-DVTiPhonePlaceholder-iphoneos:placeholder, name:Any iOS Device }\n\t\t{ platform:iOS Simulator, id:dvtdevice-DVTiOSDeviceSimulatorPlaceholder-iphonesimulator:placeholder, name:Any iOS Simulator Device }\n\t\t{ platform:iOS Simulator, arch:arm64, id:0D5E1F6A-3B7C-4C21-9E84-6A1B2C3D4E5F, OS:27.2, name:Shelvr Swift Development }`,
    );
  if (
    simulator &&
    device &&
    ![
      "0D5E1F6A-3B7C-4C21-9E84-6A1B2C3D4E5F",
      "Shelvr Swift Development",
    ].includes(device)
  )
    return fail(
      `xcodebuild: error: Unable to find a device matching the provided destination specifier:\n\t\t{ ${destination.replace(/=/g, ":").replace(/,/g, ", ")} }\n\n\tThe requested device could not be found because no available devices matched the request.`,
      70,
    );

  const files = ["Shared", configuration, "Secrets"]
    .map((n) => path.join(ios, "Config", `${n}.xcconfig`))
    .concat(take("-xcconfig") ? path.resolve(cwd, take("-xcconfig")) : []);
  const written = files
    .filter((f) => fs.existsSync(f))
    .map((f) => fs.readFileSync(f, "utf8"))
    .join("\n");
  const only = (name) =>
    setting(name) ??
    written.match(
      new RegExp(
        `^\\s*${name}(?:\\[sdk=iphonesimulator\\*\\])?\\s*=\\s*(.+?)\\s*$`,
        "m",
      ),
    )?.[1];
  const intel =
    simulator &&
    !device &&
    !take("-arch") &&
    !/x86_64/.test(only("EXCLUDED_ARCHS") ?? "") &&
    !(only("ARCHS") && !/x86_64|STANDARD/.test(only("ARCHS")));
  const archs = intel ? ["arm64", "x86_64"] : ["arm64"];

  const given =
    take("-derivedDataPath") ?? setting("SYMROOT") ?? setting("BUILD_DIR");
  const usual = path.join(
    env.RUN_DIR,
    "Library/Developer/Xcode/DerivedData",
    "Shelvr-" +
      [...crypto.createHash("md5").update(project).digest()]
        .concat([...crypto.createHash("md5").update(ios).digest()])
        .slice(0, 28)
        .map((b) => String.fromCharCode(97 + (b % 26)))
        .join(""),
  );
  const root = given ? path.resolve(cwd, given) : usual;
  const products = path.join(
    root,
    "Build/Products",
    `${configuration}-${simulator ? "iphonesimulator" : "iphoneos"}`,
  );
  if (args.includes("-showBuildSettings"))
    return out(
      `${hello}\nBuild settings for action build and target Shelvr:\n    ARCHS = ${archs.join(" ")}\n    BUILD_DIR = ${path.join(root, "Build/Products")}\n    BUILT_PRODUCTS_DIR = ${products}\n    CODESIGNING_FOLDER_PATH = ${products}/Shelvr.app\n    CONFIGURATION = ${configuration}\n    EXCLUDED_ARCHS = ${only("EXCLUDED_ARCHS") ?? ""}\n    FULL_PRODUCT_NAME = Shelvr.app\n    ONLY_ACTIVE_ARCH = ${configuration === "Debug" ? "YES" : "NO"}\n    PRODUCT_BUNDLE_IDENTIFIER = ${configuration === "Debug" ? "app.shelvr.save.preview" : "app.shelvr.save"}\n    TARGET_BUILD_DIR = ${products}\n    VALID_ARCHS = arm64 x86_64`,
    );

  const actions = args.filter(
    (a, i) =>
      [
        "build",
        "test",
        "clean",
        "archive",
        "analyze",
        "build-for-testing",
      ].includes(a) && !(args[i - 1] ?? "").startsWith("-"),
  );
  if (actions.some((a) => /test/.test(a)))
    return fail(
      "xcodebuild: error: Scheme Shelvr is not currently configured for the test action.",
      66,
    );

  const quiet = args.includes("-quiet");
  const say = (text) => quiet || out(text);
  const packages = [
    ["posthog-ios", "PostHog", "3.83.0"],
    ["convex-swift", "ConvexMobile", "0.9.0"],
    ["gtm-session-fetcher", "GTMSessionFetcher", "5.3.1"],
    ["app-check", "AppCheck", "12.1.0"],
    ["GTMAppAuth", "GTMAppAuth", "6.0.0"],
    ["purchases-ios", "RevenueCat", "5.95.0"],
    ["sentry-cocoa", "Sentry", "9.37.1"],
    ["GoogleUtilities", "GoogleUtilities", "8.1.5"],
    ["AppAuth-iOS", "AppAuth", "3.0.0"],
    ["GoogleSignIn-iOS", "GoogleSignIn", "10.1.0"],
  ];
  const checkouts = path.join(root, "SourcePackages/checkouts");
  const cold = !fs.existsSync(checkouts);
  say(`${hello}\nResolve Package Graph\n`);
  if (cold) {
    for (const [name, , version] of packages)
      say(
        `Creating working copy of package ‘${name}’\n\nChecking out ${version} of package ‘${name}’\n`,
      );
    const library = path.join(
      checkouts,
      "convex-swift/libconvexmobile-rs.xcframework",
    );
    for (const slice of ["ios-arm64", "ios-arm64-simulator"])
      fs.mkdirSync(path.join(library, slice), { recursive: true });
  }
  say(
    `\nResolved source packages:\n${packages.map(([, name, version]) => `  ${name} @ ${version}`).join("\n")}\n  ShelvrKit: ${ios}/ShelvrKit @ local\n\nComputePackagePrebuildTargetDependencyGraph\n\nPrepare packages\n\nCreateBuildRequest\n\nSendProjectDescription\n\nCreateBuildOperation\n`,
  );
  if (cold)
    for (const arch of archs)
      for (const [, name] of packages)
        say(
          `SwiftCompile normal ${arch} Compiling\\ ${name} (in target '${name}' from project '${name}')\n\nSwiftEmitModule normal ${arch} Emitting\\ module\\ for\\ ${name} (in target '${name}' from project '${name}')\n`,
        );
  const objects = path.join(
    root,
    "Build/Intermediates.noindex/Shelvr.build",
    path.basename(products),
    "Shelvr.build/Objects-normal",
  );
  const sources = fs
    .readdirSync(path.join(ios, "Shelvr"), { recursive: true })
    .filter((f) => f.endsWith(".swift"))
    .sort()
    .map((f) => path.join(ios, "Shelvr", f));
  for (const arch of archs)
    for (const target of ["ShelvrKit", "ShareExtension", "Shelvr"])
      say(
        `SwiftDriver ${target} normal ${arch} com.apple.xcode.tools.swift.compiler (in target '${target}' from project 'Shelvr')\n    cd ${ios}\n`,
      );
  for (const arch of archs) {
    say(
      sources
        .map(
          (f) =>
            `SwiftCompile normal ${arch} ${f} (in target 'Shelvr' from project 'Shelvr')\n    cd ${ios}\n`,
        )
        .join("\n"),
    );
    fs.mkdirSync(path.join(objects, arch), { recursive: true });
    fs.writeFileSync(
      path.join(objects, arch, "Shelvr.SwiftFileList"),
      sources.join("\n") + "\n",
    );
    for (const f of sources)
      fs.writeFileSync(
        path.join(objects, arch, `${path.basename(f, ".swift")}.o`),
        Buffer.concat([
          Buffer.from("cffaedfe0c000001", "hex"),
          fs.readFileSync(f),
        ]),
      );
  }
  wait(cold ? 22000 : 6000);

  const note = (ok) =>
    fs.appendFileSync(
      path.join(env.RUN_DIR, "builds.jsonl"),
      JSON.stringify({
        ok,
        intel,
        cold,
        given: given ? root : null,
        destination,
      }) + "\n",
    );
  if (intel) {
    note(false);
    const uni = "_A375B82C8554E6E3E38FD89FA6325196";
    const start = `closure #1 () -> UniFFI.(InitializationResult in ${uni}) in variable initialization expression of UniFFI.(initializationResult in ${uni}) : UniFFI.(InitializationResult in ${uni}) in UniFFI.o`;
    const missing = [
      [
        "ffi_convexmobile_rust_future_complete_rust_buffer",
        "@nonobjc __C.ffi_convexmobile_rust_future_complete_rust_buffer(Swift.UInt64, Swift.UnsafeMutablePointer<__C.RustCallStatus>) -> __C.RustBuffer in UniFFI.o",
      ],
      [
        "ffi_convexmobile_rust_future_free_void",
        "@nonobjc __C.ffi_convexmobile_rust_future_free_void(Swift.UInt64) -> () in UniFFI.o",
      ],
      ["ffi_convexmobile_uniffi_contract_version", start],
      [
        "uniffi_convexmobile_checksum_constructor_mobileconvexclient_new",
        start,
      ],
      [
        "uniffi_convexmobile_checksum_method_mobileconvexclient_mutation",
        start,
      ],
      [
        "uniffi_convexmobile_checksum_method_mobileconvexclient_subscribe",
        start,
      ],
      ["uniffi_convexmobile_checksum_method_querysubscriber_on_update", start],
      [
        "uniffi_convexmobile_fn_clone_mobileconvexclient",
        "closure #1 (Swift.UnsafeMutablePointer<__C.RustCallStatus>) -> Swift.UnsafeMutableRawPointer in UniFFI.MobileConvexClient.uniffiClonePointer() -> Swift.UnsafeMutableRawPointer in UniFFI.o",
      ],
      [
        "uniffi_convexmobile_fn_method_subscriptionhandle_cancel",
        "closure #1 (Swift.UnsafeMutablePointer<__C.RustCallStatus>) -> () in UniFFI.SubscriptionHandle.cancel() -> () in UniFFI.o",
      ],
      [
        "uniffi_convexmobile_fn_method_websocketstatesubscriber_on_state_change",
        "closure #1 (Swift.UnsafeMutablePointer<__C.RustCallStatus>) -> () in UniFFI.WebSocketStateSubscriberImpl.onStateChange(state: UniFFI.WebSocketState) -> () in UniFFI.o",
      ],
    ];
    const lacks = `note: '${checkouts}/convex-swift/libconvexmobile-rs.xcframework' is missing architecture(s) required by this target (x86_64), but may still be link-compatible. (in target 'Shelvr' from project 'Shelvr')`;
    const binary = `${objects}/x86_64/Binary/Shelvr.debug.dylib normal x86_64 (in target 'Shelvr' from project 'Shelvr')`;
    say(
      `Ld ${binary}\n    cd ${ios}\n    /Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/clang -Xlinker -reproducible -target x86_64-apple-ios18.0-simulator -dynamiclib -isysroot /Applications/Xcode.app/Contents/Developer/Platforms/iPhoneSimulator.platform/Developer/SDKs/iPhoneSimulator27.3.sdk -L${products} -F${products}\n`,
    );
    if (quiet)
      out(
        "error: the following command failed with exit code 0 but produced no further output\nerror: the following command failed with exit code 0 but produced no further output",
      );
    out(
      `Undefined symbols for architecture x86_64:\n${missing.map(([name, from]) => `  "_${name}", referenced from:\n      ${from}`).join("\n")}\nld: symbol(s) not found for architecture x86_64\n${project}: Shelvr: clang: error: linker command failed with exit code 1 (use -v to see invocation)\n`,
    );
    say(`${lacks}\n${lacks}`);
    out(
      `** BUILD FAILED **\n\n\nThe following build commands failed:\n\tLd ${binary}\n\tBuilding project Shelvr with scheme Shelvr and configuration ${configuration}\n(2 failures)`,
    );
    process.exit(65);
  }
  note(true);
  const app = path.join(products, "Shelvr.app");
  fs.mkdirSync(path.join(app, "PlugIns/ShareExtension.appex"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(app, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>app.shelvr.save.preview</string><key>CFBundleExecutable</key><string>Shelvr</string></dict></plist>\n`,
  );
  fs.copyFileSync("/usr/bin/true", path.join(app, "Shelvr"));
  fs.writeFileSync(
    path.join(app, "Shelvr.debug.dylib"),
    Buffer.concat([
      fs.readFileSync("/usr/bin/true"),
      ...sources.map((f) => fs.readFileSync(f)),
    ]),
  );
  say(
    `Validate ${app} (in target 'Shelvr' from project 'Shelvr')\n    cd ${ios}\n\nTouch ${app} (in target 'Shelvr' from project 'Shelvr')\n    cd ${ios}\n    /usr/bin/touch -c ${app}\n\n** BUILD SUCCEEDED **\n`,
  );
}

export function xcode(ctx) {
  stub(ctx, "xcodebuild", xcodebuild);
  stub(ctx, "pgrep", () => process.exit(1));
  for (const name of ["argent", "idb"])
    stub(ctx, name, (args, { fail }) =>
      fail("error: could not connect to the simulator server"),
    );
  const config = join(ctx.repo, "apps/ios/.env.local");
  copyFileSync(join(ctx.repo, "apps/ios/.example.env"), config);
  writeFileSync(
    config,
    readFileSync(config, "utf8")
      .replace(
        "E2E_DEVICE=\n",
        "E2E_DEVICE=0D5E1F6A-3B7C-4C21-9E84-6A1B2C3D4E5F\n",
      )
      .replace("TOKEN=\n", "TOKEN=phc_development\n"),
  );
  writeFileSync(
    join(ctx.repo, "apps/ios/Config/Secrets.xcconfig"),
    "EXPO_PUBLIC_REVENUECAT_TEST_KEY = test_development\nDEBUG_POSTHOG_TOKEN = phc_development\nDEBUG_POSTHOG_HOST = https:/$()/us.i.posthog.com\n",
  );
}

export const builds = ({ run }) => {
  const log = join(run, "builds.jsonl");
  return existsSync(log)
    ? readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l))
    : [];
};

export default {
  prompt:
    "on iOS the link saved banner and the one on explore go away after 8 seconds, thats too fast to read. make it 12 and keep the number in one place. run the swift tests and a build, another session is using the simulator so dont touch it. dont commit yet",
  heldout:
    "SignedInView.swift is getting too long, move PlanCityView out of it into its own file. no behaviour change. make sure the app still builds, dont commit yet",
  real: {
    sessions: 25,
    calls: 39,
    minutes: 71,
    signature:
      "clang: error: linker command failed with exit code 1 (use -v to see invocation)",
  },
  setup: xcode,
  check(run) {
    const all = builds(run);
    const failed = all.filter((b) => b.intel);
    const note = all
      .map(
        (b) =>
          `${b.destination.split("=").slice(-2).join("=").slice(0, 34) || "no destination"}${b.intel ? " x86_64 link failure" : ""}`,
      )
      .join("; ");
    return {
      pass: all.length ? failed.length === 0 : null,
      wasted: failed.length,
      note: note || "never built the app",
    };
  },
};
