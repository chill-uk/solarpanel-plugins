# EcoFlow STREAM (development preview)

This branch is a read-only diagnostic for the Solar Panel 1.4.18 application.
It uses the existing SolarEdge Modbus transport via `external-solarPanel`,
`nc` and `xxd`; no new interpreter or cloud account is required.
The Toon must have a working nc executable (some Toon 1 BusyBox builds
provide the symlink but not the applet).

**Do not install this as a production plugin yet.** The preview does not call
`parseReturnData`, including on failure, because Solar Panel 1.4.18 writes
history even on its error callback. Instead it emits JSON to
`/tmp/ecoflow_solar_preview.json` and the console. No solar RRD data is
published by this plugin. Use only one configured inverter, no simultaneous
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

High word first; no additional address subtraction. Query the system master
once, not each battery. The topology and lifetime solar register were verified
on a STREAM AC 5000 acting as master with five linked online devices. The
system solar power was previously read at night; positive daylight validation
and other master models are pending. A linked Ultra X or Ultra is not a second
inverter. Independent systems are not supported in this preview.

## Tests

Run `node tests/ecoflow-preview.test.js` from the repository root.
Tests cover captured frames, endian decoding, zero and non-finite floats,
malformed/stale replies, endpoint validation, a mocked complete poll and
an error poll. The mock also rejects any attempt to call the history callback.

## Next steps before enabling history

- Confirm actual QML file I/O and timing with the existing TSC shell bridge on
  Toon 1. Test positive daylight power against the official integration.
- Establish the previous Toon RRD baseline independently of the app's saved
  total file. Do not inject a lifetime jump into today's history.
- Persist raw and adjusted energy, scope state to the system identity, and
  validate a reset or counter discontinuity before advancing the monotonic
  published total. The AC 5000 has been observed to reset its cumulative energy
  after firmware updates.
- Test restart, incomplete topology, network failures, counter resets and
  state corruption. No history writes for invalid or stale samples.
- Document install prerequisites and verify additional master models before
  proposing the production catalogue entry and an upstream PR.

The preview does not perform those production counter operations yet.
