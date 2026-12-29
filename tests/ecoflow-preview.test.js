// Run from repository root: node tests/ecoflow-preview.test.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const logs = [], writes = [], requests = [];
let response = "", failRead = false;
function XHR() {}
XHR.DONE = 4;
XHR.prototype.open = function(method, url) { this.method = method; this.url = url; };
XHR.prototype.send = function(value) {
    this.status = 200;
    if (this.method === "PUT") {
        writes.push([this.url, value]);
        if (this.url.endsWith("/modbus.txt")) {
            const frame = value.split(";")[2];
            requests.push(frame);
            const register = frame.slice(16, 20);
            const payload = {
                ac41: "000500010005", "9e4b": "447a0000", a511: "4071fbe7"
            }[register];
            response = failRead ? "" : frame.slice(0, 4) + "0000" +
                (3 + payload.length / 2).toString(16).padStart(4, "0") +
                frame.slice(12, 14) + "03" +
                (payload.length / 2).toString(16).padStart(2, "0") + payload;
        }
    } else {
        this.responseText = response;
    }
    this.readyState = XHR.DONE;
    this.onreadystatechange();
};
const ctx = vm.createContext({
    XMLHttpRequest: XHR,
    solarEnphaseDelay: (_, callback) => callback(),
    console: {log: text => logs.push(text)},
    parseReturnData: () => { throw Error("Preview must never publish to Solar Panel"); }
});
vm.runInContext(fs.readFileSync("ECOFLOW.plugin.txt", "utf8"), ctx);
assert.equal(ctx.ecoflowRequest(2, 1, 0xA511, 2), "0002000000060103a5110002");
assert.equal(ctx.ecoflowRequest(3, 1, 0xAC41, 3), "0003000000060103ac410003");
assert.equal(ctx.ecoflowFloat(ctx.ecoflowDecode("0002000000070103044071fbe7", 2, 1, 2)), 3.7809998989105225);
assert.equal(ctx.ecoflowDecode("000300000009010306000500010005", 3, 1, 3).join(","), "5,1,5");
assert.equal(ctx.ecoflowFloat([0, 0]), 0);
assert.equal(ctx.ecoflowFloat([0x447a, 0]), 1000);
assert.throws(() => ctx.ecoflowPositive([0xbf80, 0]));
assert.throws(() => ctx.ecoflowFloat([0x7f80, 0]));
assert.throws(() => ctx.ecoflowFloat([0x7fc0, 0]));
for (const frame of ["0001000000070103044071fbe7", "0002000100070103044071fbe7",
    "0002000000060103044071fbe7", "0002000000070203044071fbe7",
    "000200000003018302", "0002000000070103044071", "0002000000070103044071fbe700",
    "0002000000070103044071fbez"]) {
    assert.throws(() => ctx.ecoflowDecode(frame, 2, 1, 2));
}
assert.equal(ctx.ecoflowEndpoint("192.168.1.128", "").port, 502);
assert.equal(ctx.ecoflowEndpoint("192.168.1.128:1502", "3").unit, 3);
for (const host of ["192.168.1.128;bad", "192.168.1.256", "192.168.1.128:0",
    "192.168.1.128:65536", "http://192.168.1.128"]) {
    assert.throws(() => ctx.ecoflowEndpoint(host, ""));
}
ctx.getSolarData("", "", "", "", "192.168.1.128", 0);
const preview = () => JSON.parse(writes.filter(w => w[0].endsWith("/ecoflow_solar_preview.json")).pop()[1]);
assert.equal(preview().result, "ok");
assert.equal(preview().pvPowerW, 1000);
assert.equal(preview().rawSolarWh, 3781);
assert.equal(preview().deviceCount, 5);
assert.equal(preview().complete, true);
assert.equal(requests.length, 3);
assert.equal(ctx.ecoflowBusy, false);
failRead = true;
ctx.getSolarData("", "", "", "", "192.168.1.128", 0);
assert.equal(preview().result, "error");
assert.equal(requests.length, 4);
assert.equal(ctx.ecoflowBusy, false);
ctx.getSolarData("", "", "", "", "bad host", 0);
assert.equal(preview().result, "error");
assert.equal(requests.length, 4);
console.log("EcoFlow preview tests passed");
