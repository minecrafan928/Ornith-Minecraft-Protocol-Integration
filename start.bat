@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18+ is required. Install it from https://nodejs.org and try again.
  pause
  exit /b 1
)

where ollama >nul 2>nul
if errorlevel 1 (
  echo Ollama is required. Install it from https://ollama.com and try again.
  pause
  exit /b 1
)

ollama list | findstr /i "ornith-1.5:9b" >nul 2>nul
if errorlevel 1 (
  echo Pulling ornith-1.5:9b...
  ollama pull ornith-1.5:9b
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

ollama list | findstr /i "nomic-embed-text" >nul 2>nul
if errorlevel 1 (
  echo Pulling nomic-embed-text...
  ollama pull nomic-embed-text
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

echo Writing all 9 custom 00_*.md reference files into docs\...
node -e "import fs from 'node:fs'; fs.mkdirSync('./docs',{recursive:true}); const files={'00_mc26_verified_overrides.md':'# Verified Java Edition 26.3 / 26.4 Protocol & Internals Reference\n\n## Position 64-Bit Packing and Decoding (Java 1.14+ including 26.3 and 26.4)\nModern `Position` (8 bytes, signed 64-bit big-endian long) packs X, Z, then Y (NOT X, Y, Z):\n- X: 26 MSBs (bits 63..38), signed two\'s complement, range `-33554432` to `33554431`, mask `0x3FFFFFFL`, encode shift `<< 38`.\n- Z: 26 middle bits (bits 37..12), signed two\'s complement, range `-33554432` to `33554431`, mask `0x3FFFFFFL`, encode shift `<< 12`.\n- Y: 12 LSBs (bits 11..0), signed two\'s complement, range `-2048` to `2047`, mask `0xFFFL`, NO encode shift (shift 0).\n\n```java\nlong packed = ((x & 0x3FFFFFFL) << 38) | ((z & 0x3FFFFFFL) << 12) | (y & 0xFFFL);\nint x = (int) (packed >> 38);\nint z = (int) (packed << 26 >> 38);\nint y = (int) (packed << 52 >> 52);\n```\nAlways use arithmetic right shift (`>>`), never unsigned right shift (`>>>`). Ignore legacy pre-1.14 `22 / 22 / 20` (`0x3FFFFF`, `<< 42`, `<< 20`) formulas.\n\n## Java 26.3 Client Windowing, Input & Rendering Baseline\n- Windowing/input migrated from GLFW (`org.lwjgl.glfw.GLFW` removed) to SDL3.\n- `InputConstants` lives at `com.mojang.blaze3d.platform.InputConstants`; `KeyMapping` takes `(String, int, Category)`.\n- `GameRenderer.renderLevel()` takes no arguments (`renderLevel()V`), and `GpuBufferSlice` lives at `com.mojang.renderpearl.api.buffers.GpuBufferSlice`.\n','00_netty_pipeline.md':'# Netty Pipeline Ordering (Java 26.3 / 26.4)\n- Inbound order (both enabled): TCP -> `decrypt` -> `splitter` (VarInt21FrameDecoder) -> `decompress` -> `decoder` (state-specific packet decoder).\n- Outbound order (both enabled): `encoder` -> `compress` -> `prepender` (VarInt21LengthFieldPrepender) -> `encrypt` -> TCP.\n- Compression wraps `[DataLength VarInt][Payload]`; `DataLength = 0` sends `[PacketID VarInt][RawBytes]` uncompressed.\n- AES/CFB8 uses a continuous cipher stream with `key = IV = sharedSecret`; never reset per packet.\n- In 26.4, codec updates wait for acknowledgement (`minecraft:login_acknowledged` or `minecraft:options_applied`) before taking effect on subsequent packets.\n','00_wire_types.md':'# Core Wire Data Types (Java 26.3 / 26.4)\n- `Boolean`: 1 byte (`0x00` false, `0x01` true).\n- `VarInt`: signed 32-bit LEB128 (max 5 bytes, no ZigZag; negative values take 5 bytes).\n- `VarLong`: signed 64-bit LEB128 (max 10 bytes, no ZigZag; negative values take 10 bytes).\n- `String (N)`: VarInt UTF-8 byte length followed by UTF-8 bytes (max `N * 3` bytes on wire; `N` is max UTF-16 code units).\n- `Identifier`: `String (32767)` formatted as lowercase `namespace:path` (default namespace `minecraft`).\n- `Prefixed Array<T>`: `VarInt` count followed by `count` encoded `T` elements.\n- `Prefixed Optional<T>`: `Boolean` present flag followed by `T` only when true.\n- `Either<X, Y>`: `Boolean` flag (`true` = `X`, `false` = `Y`) followed by the chosen branch.\n- `UUID`: two big-endian signed 64-bit longs (MSB then LSB, 16 bytes total).\n- `Position`: 8-byte signed long packing `X` (26 bits, `<< 38`), `Z` (26 bits, `<< 12`), and `Y` (12 bits, shift 0).\n- `Angle`: unsigned byte in `1/256` full-turn steps (`degrees * 256 / 360`).\n','00_protocol_versions.md':'# Protocol Version & State Anchors (Java 26.3 / 26.4)\n- Java `26.3` (Wilderness Bound) = protocol `777`.\n- Java `26.4` (Deep Freeze) = protocol `778`.\n- Java `26.4.1` = protocol `779`.\n- Connection states: `Handshaking` -> `Status` (Next State `1`), `Login` (Next State `2`), or `Transfer` (Next State `3`).\n- `Login` transitions to `Configuration` after `minecraft:login_finished` (`S -> C`) and `minecraft:login_acknowledged` (`C -> S`).\n- `Configuration` transitions to `Play` after `Finish Configuration` (`S -> C`) and `Acknowledge Finish Configuration` (`C -> S`).\n- `Play` can re-enter `Configuration` via Start Configuration (`S -> C`) and Acknowledge Configuration (`C -> S`).\n','00_login_config_flow.md':'# Login & Configuration State Rules (Java 26.4)\n- `Clientbound` = `S -> C` (server sends); `Serverbound` = `C -> S` (client sends).\n- Serverbound `minecraft:intention` host allows up to `1024` chars with URI query params (`<host>?k=v&flag`), percent-encoded; `_` prefix is reserved for vanilla (`<id>@<host>` -> `<host>?_id=<id>`, SRV origin stored in `_o`).\n- `Encryption Request` is `S -> C`; `Encryption Response` is `C -> S` (encrypted Shared Secret + Verify Token).\n- `minecraft:apply_options` (`S -> C`) pairs with `minecraft:options_applied` (`C -> S`).\n- Configuration includes `minecraft:mod_list` custom payload (vanilla sends empty payload; loaders populate mod entries).\n- Sending any `Registry Data` during reconfiguration clears prior synchronized registries and tags; omitting `Registry Data` retains prior synced tags unless overridden.\n- Unrecognized clientbound plugin-channel payloads are capped at `1048576` bytes (`1 MiB`); serverbound payloads are capped at `32767` bytes.\n','00_entity_sync.md':'# Entity Metadata & Position Sync Rules\n- Entity metadata list terminates with index byte `0xFF`; each entry encodes `[index Unsigned Byte][serializer VarInt][value]`.\n- Base `Entity` index `0` bitmask (Byte): `0x01` on fire, `0x02` crouching, `0x08` sprinting, `0x10` swimming, `0x20` invisible, `0x40` glowing, `0x80` elytra flying.\n- Subclasses inherit base `Entity` index `0` unchanged and place their own bitmasks at higher indices (never layered onto index `0`). For example, Armor Stand flags (`0x01` Is Small, `0x04` Has Arms, `0x08` Has no BasePlate, `0x10` Is Marker) live at index `15`, separate from index `0`.\n- Relative move deltas encode `delta * 4096` as signed 16-bit shorts (range `-8` to `+7.999755859375` blocks per packet).\n- Full entity position sync carries double coordinates, double velocity, float yaw/pitch, and full-precision head rotation.\n','00_chunk_sections.md':'# Chunk & Section Wire Layout\n- World height splits vertically into `16x16x16` sections from `min_y` upward (`sectionCount = height / 16`).\n- Each chunk section encodes `[blockCount Short][blockStates PalettedContainer][biomes PalettedContainer]`.\n- Paletted container modes: `0` bits per entry (single-value palette), indirect palette (`4..8` bits for blocks, `1..3` bits for biomes), or direct global palette.\n- Packed long arrays never span entries across 64-bit `long` boundaries in `1.16+` (`entriesPerLong = floor(64 / bitsPerEntry)`).\n- Heightmaps travel as compacted long arrays aligned to `ceil(log2(height + 1))` bits per column.\n','00_slots_components.md':'# Slot, Hashed Slot & Data Component Framing\n- Modern `Slot` starts with `itemCount VarInt`; `0` means empty slot with no trailing item ID or components.\n- Non-empty `Slot` encodes `itemId VarInt`, `addedComponentCount VarInt`, `removedComponentCount VarInt`, added component entries (`[typeId VarInt][componentPayload]`), then removed component type IDs (`typeId VarInt`).\n- Serverbound container click verification uses `Hashed Slot`: `hasItem Boolean`; when `true`, encodes `itemId VarInt`, `itemCount VarInt`, prefixed array of added components as paired `[typeId VarInt][crc32c Int]` entries, and prefixed array of removed component type IDs (`typeId VarInt`).\n- `crc32c` is a signed 32-bit CRC32C checksum (not standard IEEE CRC32) to save bandwidth and prevent desync spoofing.\n- Container clicks carry `windowId`, `stateId VarInt`, `slot Short`, `button Byte`, `mode VarInt`, changed slot map, and carried item.\n','00_movement_sequencing.md':'# Block Action Sequence IDs & Movement Rules\n- Player block-breaking, block-placing (`Use Item On`), and `Use Item` packets carry a monotonically increasing `sequence VarInt` per world interaction batch.\n- Server confirms predicted client state via `Acknowledge Block Change` (`S -> C`) carrying the highest processed `sequence VarInt`.\n- Movement packets validate finite coordinates (rejecting `NaN` and `Infinity`), horizontal speed caps, and ground-state flags.\n- Teleport confirmation requires echoing the exact `teleportId VarInt` in `Confirm Teleportation` (`C -> S`) before normal movement updates resume.\n'}; for (const [name,body] of Object.entries(files)) { fs.writeFileSync('./docs/' + name, body, 'utf8'); }"
if errorlevel 1 (
  pause
  exit /b 1
)

echo Fetching Minecraft Wiki pages into docs\...
node fetch-wiki.mjs
if errorlevel 1 (
  pause
  exit /b 1
)

echo Indexing docs\...
node rag.mjs index
if errorlevel 1 (
  pause
  exit /b 1
)

node rag.mjs %*
pause
