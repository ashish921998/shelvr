const APP_SIGNING_CERTIFICATES = [
  "98:33:3D:D8:16:F9:95:E9:97:E4:1F:7C:42:87:46:81:D7:04:77:EE:7F:F3:9A:DB:AF:2C:42:7B:E7:BF:5E:EF",
  "3C:BB:8A:D5:30:57:45:B7:6E:73:2C:FC:7D:86:13:EA:9A:4E:9B:88:99:56:F6:80:00:DE:45:BE:67:61:A7:7C",
  "60:7E:BE:54:E4:14:E1:7B:BB:01:96:BE:6F:A4:17:57:7E:96:0D:62:38:B3:03:6E:C8:18:06:9A:EC:D2:34:08",
  "AF:22:5C:FB:EB:DB:2D:20:F0:67:5A:67:6F:B2:98:62:32:34:B3:54:D9:53:76:89:EE:F9:B9:E5:97:72:31:C6",
];

export function GET() {
  return Response.json(
    [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "app.shelvr.save",
          sha256_cert_fingerprints: APP_SIGNING_CERTIFICATES,
        },
      },
    ],
    { headers: { "cache-control": "public, max-age=3600" } },
  );
}
