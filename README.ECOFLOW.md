# EcoFlow STREAM (development preview)

This branch is a read-only Modbus diagnostic with a local shadow counter for the Solar Panel 1.4.18 application.
It uses the existing SolarEdge Modbus transport via `external-solarPanel`,
`nc` and `xxd`; no new interpreter or cloud account is required.
The Toon must have a working nc executable (some Toon 1 BusyBox builds
provide the symlink but not the applet).

**Do not install this as a production plugin yet.** The preview does not call
`parseReturnData`, including on failure, because Solar Panel 1.4.18 writes
history even on its error callback. Instead it emits JSON to
`/tmp/ecoflow_solar_preview.json` and the console. No solar RRD data is
published by this plugin. Version 0.2.0 persists a separate diagnostic counter
under the appData directory; it cannot modify grid or solar RRD history. Use only one configured inverter, no simultaneous
Modbus plugins, and leave the live catalogue unchanged.

## Register map

All addresses below are wire addresses, read holding registers (FC03), unit 1
by default. The official integration is the register reference:
https://github.com/ecoflow-oasis-official/ha-ecoflow-official

| Wire address | Count | Meaning | Format |
| --- | ---: | --- | --- |
| 44097 (0xAC41) | 3 | System device count, master flag, online count | uint16 each |
| 40523 (0x9E4B) | 2 | System solar power | float32 W |
| 42257 (0xA511) | 2 | System cumulative solar energy | float32 kWh |
| 44101 (0xAC45) | 2 | Firmware system group ID | uint32 |

High word first; no additional address subtraction. Query the system master
once, not each battery. The topology and lifetime solar register were verified
on a STREAM AC 5000 acting as master with five linked online devices. The complete 0.1.0 polling sequence was verified on rooted Toon 1. The
system solar power was read at night; positive daylight validation and other master models are pending. The group-ID
register was additionally verified directly on the AC 5000. A linked Ultra X or Ultra is not a second
inverter. Independent systems are not supported in this preview.

## Communication retries (0.2.1)

Each FC03 request allows up to two additional sends after a failed response,
with a fresh transaction ID each time. The existing output file is checked
for each transaction before resending. Requests remain sequential; the
preview reports readRetries and the failing register if all attempts fail.

## Preview counter (0.2.0)

Before the first run, explicitly create a state file only if absent:

    STATE=/mnt/data/tsc/appData/ecoflow_stream_preview_counter.json
    [ -e "$STATE" ] || printf '%s' '{"version":1,"phase":"new"}' > "$STATE"

The first complete, valid sample establishes a zero-Wh adjusted baseline.
The counter advances by raw Wh differences only; stable samples do not write
flash. A group or membership count change freezes the counter, as does a
missing or corrupt state. A decrease is held until a near-zero reset is
observed across three complete polls with positive generation, and only the
generation observed since the first reset sample is added. Ambiguous drops
require investigation. A generous 100 kW sanity ceiling is used to reject
obviously implausible increases; it is not a device rating. Even sustained
low readings can theoretically be transient, so reset confirmation needs
further live and simulated testing before production.

The shadow state is written with QML file I/O and verified by reading back.
This is not an atomic filesystem transaction; on interrupted or corrupt writes
it fails closed rather than silently reinitializing. Production should use
an atomic persistence mechanism or recoverable journal. No automatic history
writes are implemented. The preview baseline may be reset explicitly at final
production activation if the user wants a fresh zero at that time.

## Tests

Run `node tests/ecoflow-preview.test.js` from the repository root.
Tests cover captured frames, endian decoding, zero and non-finite floats,
malformed/stale replies, endpoint validation, a mocked complete poll and
an error poll. Counter tests cover zero initialization, normal increases,
partial topology, group/member changes, implausible increases, clock regressions,
reset confirmation, restart, and missing/corrupt state. The mock rejects any
attempt to call the history callback.

## Next steps before enabling history

- Confirm actual QML file I/O and timing with the existing TSC shell bridge on
  Toon 1. Test positive daylight power against the official integration.
- Establish the previous Toon RRD baseline independently of the app's saved
  total file. Do not inject a lifetime jump into today's history.
- Validate the shadow counter and group ID on device. Harden persistence and
  reset recovery before advancing a published total. The AC 5000 has been
  observed to reset its cumulative energy after firmware updates.
- Test restart, incomplete topology, network failures, counter resets and
  state corruption. No history writes for invalid or stale samples.
- Document install prerequisites and verify additional master models before
  proposing the production catalogue entry and an upstream PR.

The preview does not perform those production counter operations yet.


## Recoverable journal and gated publication (0.3.0)

Upgrade from 0.2.x without deleting the existing state at
/mnt/data/tsc/appData/ecoflow_stream_preview_counter.json. It becomes slot A;
slot B is ecoflow_stream_preview_counter.b.json in the same directory.
The next poll migrates the state automatically, retaining rawWh, totalWh,
group identity and reset tracking. Both records have a sequence number and
checksum after subsequent changed samples. The newest valid record is used;
a write targets the other slot and is read back before it is accepted.
A single interrupted write is recoverable; these are not fsync/rename-based
atomic writes and losing both slots requires operator recovery.

The daily journal starts at migration (rather than guessing when historical
preview energy was generated). The cumulative total is preserved. Therefore
the first day's daily metric may exclude energy accumulated before migration.
After midnight each new local-day baseline is recorded, assigning any
inter-poll generation to the new day. Solar Panel's existing midnight callback
receives the previous day journal total when available.

Publishing is OFF unless the operator creates
/mnt/data/tsc/appData/ecoflow_stream_publish.enabled containing YES.
Do not enable it until journal migration, live reading, native metric baseline
and installed application's integration have been validated. Publishing
uses the existing successful parseReturnData callback only, with watts,
adjusted cumulative Wh and journal daily Wh. No error callbacks are sent.
Invalid/partial samples, ambiguous resets, degraded journal, a higher
application total, multiple inverter configuration or date mismatch hold
publication. The preview reports publicationStatus and journalSequence.
Removing the marker stops future calls; it does not undo historical data.

Node tests cover migration, checksum rejection, recovery, fail-closed missing
state, opt-in and disabled/error/held callback paths, and simulated midnight
callback semantics. Live Qt runtime migration and publishing are still pending;
native hourly/daily history behavior after missed polling windows must be
verified. Keep the existing energy backup and do not submit upstream yet.

## QML publication compatibility (0.3.1)

Solar Panel 1.4.18 defines dtime as a string despite assigning a numeric
HHMM in its timer. Normalise and validate that property before invoking the
callback. Held submissions now report publicationHoldReason, including app
counter ahead, invalid clock/date, incomplete topology, or degraded journal.
No database writes have yet been verified on device; the 0.3.0 held status
prevented its first live test from publishing.
