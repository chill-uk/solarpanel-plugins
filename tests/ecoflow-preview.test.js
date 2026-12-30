// Run from repository root: node tests/ecoflow-preview.test.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const logs = [], writes = [], requests = [];
let response = "", failRead = false, failOnce = "";
const files = { "file:///mnt/data/tsc/appData/ecoflow_stream_preview_counter.json": JSON.stringify({version: 1, phase: "new"}) };
function XHR() {}
XHR.DONE = 4;
XHR.prototype.open = function(method, url) { this.method = method; this.url = url; };
XHR.prototype.send = function(value) {
    this.status = 200;
    if (this.method === "PUT") {
        writes.push([this.url, value]);
        files[this.url] = value;
        if (this.url.endsWith("/modbus.txt")) {
            const frame = value.split(";")[2];
            requests.push(frame);
            const register = frame.slice(16, 20);
            const payload = {
                ac41: "000500010005", "9e4b": "447a0000", a511: "4071fbe7", ac45: "00011170"
            }[register];
            const drop = failRead || failOnce === register;
            if (failOnce === register) failOnce = "";
            response = drop ? "" : frame.slice(0, 4) + "0000" +
                (3 + payload.length / 2).toString(16).padStart(4, "0") +
                frame.slice(12, 14) + "03" +
                (payload.length / 2).toString(16).padStart(2, "0") + payload;
        }
    } else {
        this.responseText = this.url.endsWith("/modbus_output.txt") ? response : (files[this.url] || "");
    }
    this.readyState = XHR.DONE;
    this.onreadystatechange();
};
const ctx = vm.createContext({
    XMLHttpRequest: XHR,
    solarEnphaseDelay: (_, callback) => callback(),
    console: {log: text => logs.push(text)},
    inverterCount: 1, dtime: "1200", dateTimeNow: new Date(),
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
assert.equal(requests.length, 4);
assert.equal(preview().groupId, 70000);
assert.equal(preview().counterStatus, "baseline");
assert.equal(preview().adjustedSolarWh, 0);
assert.equal(ctx.ecoflowBusy, false);
failRead = true;
ctx.getSolarData("", "", "", "", "192.168.1.128", 0);
assert.equal(preview().result, "error");
assert.equal(requests.length, 7);
assert.equal(preview().readRetries, 2);
assert.match(preview().error, /44097/);
assert.equal(ctx.ecoflowBusy, false);
ctx.getSolarData("", "", "", "", "bad host", 0);
assert.equal(preview().result, "error");
assert.equal(requests.length, 7);
assert.equal(preview().readRetries, 0);
failRead = false;
failOnce = "ac45";
const beforeRetry = requests.length;
ctx.getSolarData("", "", "", "", "192.168.1.128", 0);
assert.equal(preview().result, "ok");
assert.equal(preview().readRetries, 1);
assert.equal(requests.length, beforeRetry + 5);
assert.equal(requests[requests.length-2].slice(16, 20), "ac45");
assert.equal(requests[requests.length-1].slice(16, 20), "ac45");
assert.notEqual(requests[requests.length-2].slice(0, 4), requests[requests.length-1].slice(0, 4));
assert.equal(ctx.ecoflowDecode("00040000000701030455c91002", 4, 1, 2).reduce((a,b)=>a*65536+b,0),1439240194);
console.log("EcoFlow preview tests passed");

const initial = {version: 1, phase: "new"};
let step = (state, raw, time, complete = true, group = 70000, devices = 5) => ctx.ecoflowAdvance(state, group, raw, complete, time, devices);
assert.equal(step(initial, 3781, 0, false).status, "incomplete-topology");
let state = step(initial, 3781, 0).state;
assert.equal(state.totalWh, 0);
state = step(state, 5781, 3600000).state;
assert.equal(state.totalWh, 2000);
assert.equal(step(state, 5900, 3600001).status, "implausible-increase");
assert.equal(step(state, 5800, 3599999).status, "clock-regressed");
assert.throws(() => step(state, 6000, 3900000, true, 70001));
assert.throws(() => step(state, 6000, 3900000, true, 70000, 4));
assert.throws(() => step({}, 6000, 3900000));
assert.equal(step(state, 5700, 3900000).status, "counter-decrease-needs-review");
let pending = step(state, 0, 3900000).state;
assert.equal(pending.totalWh, 2000);
assert.equal(step(pending, 0, 3950000, false).state.pending, null);
assert.equal(step(pending, 5800, 4200000).state.totalWh, 2019);
pending = step(pending, 0, 4200000).state;
assert.equal(pending.totalWh, 2000);
pending = step(pending, 0, 4500000).state;
assert.equal(pending.totalWh, 2000);
assert.equal(pending.pending.samples, 3);
state = step(pending, 100, 4800000).state;
assert.equal(state.totalWh, 2100);
assert.equal(state.resetCount, 1);
state = step(JSON.parse(JSON.stringify(state)), 1500, 8400000).state;
assert.equal(state.totalWh, 3500);
assert.equal(state.resetCount, 1);
assert.equal(step(state, 1500, 8500000).status, "unchanged");
console.log("Persistent counter tests passed");


failRead = false;
const stateFile = "file:///mnt/data/tsc/appData/ecoflow_stream_preview_counter.json";
const slotB = "file:///mnt/data/tsc/appData/ecoflow_stream_preview_counter.b.json";
const markerFile = "file:///mnt/data/tsc/appData/ecoflow_stream_publish.enabled";
assert.equal(preview().publicationStatus, "disabled");
const validA = files[stateFile], validB = files[slotB];
assert.equal(ctx.ecoflowRecord(validB, false).sequence, 1);
assert.equal(ctx.ecoflowRecord(validB, false).state.totalWh, 0);
assert.throws(() => ctx.ecoflowRecord(validB.replace("tracking", "new"), false));
// A damaged newest slot must fall back to the prior valid state and recover.
files[slotB] = '{"journalVersion":1';
ctx.getSolarData("", "", "", "", "192.168.1.128", 0);
assert.equal(preview().adjustedSolarWh, 0);
assert.equal(preview().journalDegraded, true);
assert.equal(ctx.ecoflowRecord(files[slotB], false).sequence, 1);
// Missing/corrupt both slots: never silently initialise.
delete files[stateFile]; delete files[slotB];
ctx.getSolarData("", "", "", "", "192.168.1.128", 0);
assert.equal(preview().counterStatus, "error");
assert.equal(files[stateFile], undefined);
assert.equal(files[slotB], undefined);
files[stateFile] = '{"version":1,"phase":"tracking"';
ctx.getSolarData("", "", "", "", "192.168.1.128", 0);
assert.equal(preview().counterStatus, "error");
assert.equal(files[stateFile], '{"version":1,"phase":"tracking"');
files[stateFile] = validA; files[slotB] = validB;
// Explicit opt-in; validated success only, no error callbacks.
let submitted = [];
ctx.parseReturnData = (...args) => submitted.push(args);
files[markerFile] = "YES\n";
ctx.getSolarData("", "", "", "", "192.168.1.128", 0);
assert.equal(preview().publicationStatus, "submitted");
assert.equal(submitted.length, 1);
assert.deepEqual(submitted[0], [1000,0,0,0,0,0,0,200,"succes"]);
ctx.getSolarData("", "", "", "", "192.168.1.128", 1);
assert.equal(preview().publicationStatus, "held");
assert.equal(preview().publicationHoldReason, "application-total-ahead");
assert.equal(preview().publicationAppTotalWh, 1);
assert.equal(submitted.length, 1);
ctx.inverterCount = 2;
ctx.getSolarData("", "", "", "", "192.168.1.128", 0);
assert.equal(preview().publicationStatus, "held");
assert.equal(preview().publicationHoldReason, "single-inverter-required");
assert.equal(submitted.length, 1);
ctx.inverterCount = 1;
ctx.dtime = "1260";
ctx.getSolarData("", "", "", "", "192.168.1.128", 0);
assert.equal(preview().publicationHoldReason, "invalid-application-poll-time");
assert.equal(submitted.length, 1);
ctx.dtime = "1200";
failRead = true;
ctx.getSolarData("", "", "", "", "192.168.1.128", 0);
assert.equal(preview().result, "error");
assert.equal(submitted.length, 1);
failRead = false;
delete files[markerFile];
ctx.getSolarData("", "", "", "", "192.168.1.128", 0);
assert.equal(preview().publicationStatus, "disabled");
assert.equal(submitted.length, 1);
console.log("Journal recovery, corruption, and opt-in publication tests passed");

let ledgerState = {version:1, phase:"tracking", rawWh: 5000, totalWh: 500, groupId:70000,
    deviceCount:5, resetCount:0, updatedMs:Date.now(), pending:null};
let ledger = {sequence:9, state:ledgerState, day:ctx.ecoflowDay(new Date()), dayStartWh:450, previousDayWh:120};
let roundTrip = ctx.ecoflowRecord(ctx.ecoflowEncodeRecord(ledger), false);
assert.equal(roundTrip.dayStartWh, 450);
assert.equal(roundTrip.previousDayWh, 120);
files[markerFile] = "YES";
ctx.dtime = "3";
let report = {result:"ok", complete:true, counterStatus:"advanced", adjustedSolarWh:500,
    todayWh:50, pvPowerW:25, journalDegraded:false};
ctx.ecoflowMaybePublish(report, ledger, 499);
assert.equal(submitted[submitted.length-1][2],120);
ctx.dtime = "1200";
ctx.ecoflowMaybePublish({...report}, ledger, 500);
assert.equal(submitted[submitted.length-1][2],50);
console.log("Daily callback window tests passed");
