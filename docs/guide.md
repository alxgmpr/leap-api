# LEAP

LEAP is the local JSON API on Lutron RA3, HomeWorks QSX and Caseta
processors. It is not HTTP: newline-delimited JSON over one persistent
mutual-TLS socket on **port 8081**.

Unofficial. Not affiliated with Lutron.

## Connect

1. **Find the processor.** It advertises `_lutron._tcp` over mDNS
   (`dns-sd -B _lutron._tcp`). TXT keys include `MACADDR`, `CODEVER`,
   `SYSTYPE` (`RadioRa3Processor`, `SmartBridge`), `DEVCLASS`; RA3 adds
   `SERNUM` and `CLAIM_STATUS`. The SRV port (22) is not the LEAP port.
2. **Get a client certificate** (once). See [Pairing](#pairing).
3. **Open TLS 1.2 to port 8081** with your client cert, trusting the
   processor's root CA.
4. **Send one JSON object per line**, read one JSON object per line.

Limits: 10 concurrent clients, 600 s idle timeout.

## Messages

Examples are pretty-printed. On the wire, each message is one line.

```json
{
  "CommuniqueType": "ReadRequest",
  "Header": {
    "Url": "/zone/518/status",
    "ClientTag": "1"
  }
}
```

```json
{
  "CommuniqueType": "ReadResponse",
  "Header": {
    "Url": "/zone/518/status",
    "ClientTag": "1",
    "StatusCode": "200 OK",
    "MessageBodyType": "OneZoneStatus"
  },
  "Body": {
    "ZoneStatus": {
      "href": "/zone/518/status",
      "Level": 100,
      "Zone": {
        "href": "/zone/518"
      },
      "StatusAccuracy": "Good"
    }
  }
}
```

| Field | |
|---|---|
| `CommuniqueType` | Message type, below. |
| `Header.Url` | Resource path. Echoed on the response. |
| `Header.ClientTag` | Any string you choose. Echoed on the response so you can match it. Never reuse one within a connection. |
| `Header.StatusCode` | Responses only. HTTP-style string: `"200 OK"`. |
| `Header.MessageBodyType` | Responses only. Names the payload type. |
| `Body` | Wraps the payload in one key: `{"ZoneStatus": {...}}`. The schemas in this reference describe the inner object. |

### Message types

| Request | Response | Use |
|---|---|---|
| `ReadRequest` | `ReadResponse` | Read a resource. |
| `CreateRequest` | `CreateResponse` | Create a resource, or send a command to a `commandprocessor`. |
| `UpdateRequest` | `UpdateResponse` | Update a resource. Reply echoes the updated object. |
| `DeleteRequest` | `DeleteResponse` | Delete a resource. Reply is `204 NoContent`, no body. |
| `SubscribeRequest` | `SubscribeResponse` | Read now and push changes later. See [Subscriptions](#subscriptions). |
| `UnsubscribeRequest` | `UnsubscribeResponse` | End a subscription. `204 NoContent`. |
| | `ExceptionResponse` | Error reply. Body `{"Message": "..."}`, `MessageBodyType: ExceptionDetail`. Same `ClientTag` as the request. |

### Status codes

| Code | Meaning |
|---|---|
| `102 Processing` | Not final. The real response follows on the same `ClientTag`, typically ~1 s later. Keep waiting. |
| `200 OK` | Success. |
| `201 Created` | Created. Body is the new object (or, for a zone command, the zone's status). |
| `204 NoContent` | Success, no body. Also returned for an empty collection. |
| `400 BadRequest` | Unsupported or malformed request. Also what most unsupported URLs return. |
| `404 NotFound` | No such instance. |
| `405 MethodNotAllowed` | Path exists, message type not supported. |
| `500 InternalServerError` | Server-side failure. |

## Common tasks

**List zones and their state**

- Caseta: `ReadRequest /zone`, then `/zone/status`.
- RA3: there is no flat zone list (`/zone` answers `405`). Walk areas:
  `/area`, then `/area/{id}/associatedzone` for each leaf area.
  `/zone/status` works on both.

**Set a dimmer**

```json
{
  "CommuniqueType": "CreateRequest",
  "Header": {
    "Url": "/zone/518/commandprocessor",
    "ClientTag": "2"
  },
  "Body": {
    "Command": {
      "CommandType": "GoToDimmedLevel",
      "DimmedLevelParameters": {
        "Level": 50,
        "FadeTime": "PT2S"
      }
    }
  }
}
```

Reply: `CreateResponse`, `201 Created`, body is the zone's `ZoneStatus`.
Times are ISO 8601 durations. See [Command](schema/Command.html) for every
`CommandType` and its parameters field.

**Activate a scene**

```json
{
  "CommuniqueType": "CreateRequest",
  "Header": {
    "Url": "/area/32/commandprocessor",
    "ClientTag": "3"
  },
  "Body": {
    "Command": {
      "CommandType": "GoToScene",
      "GoToSceneParameters": {
        "CurrentScene": {
          "href": "/areascene/1"
        }
      }
    }
  }
}
```

Reply: `204 NoContent`. Scenes for an area: `/area/{id}/areascene`.

**Press a button**

```json
{
  "CommuniqueType": "CreateRequest",
  "Header": {
    "Url": "/button/101/commandprocessor",
    "ClientTag": "4"
  },
  "Body": {
    "Command": {
      "CommandType": "PressAndRelease"
    }
  }
}
```

Reply: `204 NoContent`.

## Subscriptions

Send `SubscribeRequest` to a subscribable URL (marked in the reference).
The `SubscribeResponse` carries the current state, like a read. After that,
the processor pushes a frame whenever the resource changes:

- Pushes carry the **subscription's `ClientTag`** and the subscribed `Url`.
  Your pending request for that tag has already resolved, so route frames
  whose tag isn't pending to your event handler.
- Pushes are usually `ReadResponse` / `200 OK`. Button events are
  `UpdateResponse`.
- **Push bodies are deltas.** Only changed fields are sent. Merge into your
  cached object; don't replace it.
- A push arrives a few hundred ms after a change, after the command's own
  reply.
- **Subscriptions die with the connection.** Re-subscribe after reconnecting,
  and fail any requests that were in flight.
- **Subscribe to collections, not single zones.** On RA3, `/zone/{id}/status`
  answers `405`. Watch `/zone/status` or `/area/{id}/status` instead.
- A `204` subscribe response is still a subscription, just with nothing to
  report yet.

Useful subscriptions:

| Url | Pushes |
|---|---|
| `/zone/status` | Zone level changes (`ZoneStatuses`, only the changed zones). |
| `/area/status` | Area level and occupancy changes. |
| `/device/status` | Device status changes. |
| `/button/{id}/status/event` | `{"ButtonStatus":{"Button":{"href":...},"ButtonEvent":{"EventType":"Press"}}}`, then `Release`. Subscribe answers `204` with no initial state. |
| `/led/{id}/status` | Keypad LED state (`LEDStatus`, `State: On/Off`). |

Caseta extras:

- On connect, before you send anything, the bridge sends two untagged
  `SubscribeResponse` `204` frames for `/device/status/deviceheard` and
  `/zone/status/deprecated/level`. It has subscribed you.
- Each zone change also pushes an untagged frame on
  `/zone/{id}/status/level`, in addition to the tagged `/zone/status` push.
  Dedupe if you watch both.
- `/device/status/deviceheard` pushes when a new device joins.

## Paging and filters

Paged collections (marked in the reference) take a page size in the
request header:

```json
{"CommuniqueType":"ReadRequest","Header":{"Url":"/zone/status","Paging":{"MaxResultCount":10}}}
```

The response header carries `"Paging":{"ContinuationToken":"..."}`. Send
the token back in the same place, beside `MaxResultCount`, for the next
page. The last page has no token, or answers `204` when the count divides
evenly. A page can hold fewer items than asked for. Without `Paging`, the
whole collection comes back.

Some collections filter with a `where` query string, `Key:value`. String
values are double-quoted, numbers are bare:

- `/device?where=SerialNumber:90817263`
- `/device?where=IsThisDevice:true` (the processor itself; `false` lists
  every other device, even where a bare `/device` answers `204`)
- `/device/status?where=Device.href:"/device/1"`
- `/timeclockevent?where=ScheduleType:"DayOfWeek"`
- `/service?where=Type:"BACnet"`

An unsupported key answers `400` with `<Key> is not a supported query.`.
A malformed one answers `400` `Unable to parse URL`.

## Create, update, delete

- `CreateRequest` → `201 Created`, body is the created object
  (`One<Type>Definition`). The server may normalize your input; trust the
  reply, not the request. Created objects can come with child objects
  (e.g. a timeclock event gets a programming model).
- `UpdateRequest` → `200 OK`, body is the updated object. Sending back a
  body you just read is not always accepted: RA3 takes it for a control
  station, refuses it for a zone (400), and only updates `Column` button
  groups (400 otherwise). LEDs take no `UpdateRequest` (405).
- `DeleteRequest` → `204 NoContent`. Deletes cascade to child objects.

## RA3 vs Caseta

| | RA3 / QSX | Caseta |
|---|---|---|
| Flat `/zone`, `/device` lists | No (`405` / `204`). Walk `/area`. | Yes |
| `/zone/{id}/tuningsettings`, `phasesettings`, `countdowntimer` | No | Yes |
| `/device/{id}/ledsettings` | `500` | Yes |
| `/system/action` | No | Yes |
| `UpdateRequest /zone/{id}` with the zone's own body | `400` | `200` |
| Auto-subscribe on connect | No | Yes |

Endpoints in the reference are tagged with the platforms known to answer a
read. Untagged paths exist in firmware but haven't been seen to answer.

## Pairing

The processor only accepts clients whose certificate it has signed.

**Caseta** (what `pylutron_caseta` does):

1. TLS to **port 8083** with Lutron's well-known LAP client certificate.
2. Wait for a status frame whose `Permissions` include `PhysicalAccess`.
   That appears when someone presses the button on the bridge.
3. Send an RSA-2048 CSR:

   ```json
   {
     "Header": {
       "RequestType": "Execute",
       "Url": "/pair",
       "ClientTag": "get-cert"
     },
     "Body": {
       "CommandType": "CSR",
       "Parameters": {
         "CSR": "<PEM>",
         "DisplayName": "my-client",
         "DeviceUID": "000000000000",
         "Role": "Admin"
       }
     }
   }
   ```

4. The reply's `SigningResult` holds `Certificate` and `RootCertificate`.
   Use both for LEAP on 8081.

**RA3 / QSX** (Lutron app flow): connect to 8081 unauthenticated, read
`/certificate/root` for the processor's root CA, generate an EC P-256 key
and CSR, submit it to `/pair`, and store the signed certificate. After
pairing, `/certificate/root` returns `400`.

Check a new certificate with `ReadRequest /server/1/status/ping`, which
returns `{"PingResponse": {"LEAPVersion": ...}}`.

## Other ports

| Port | |
|---|---|
| TCP 8081 | LEAP over mutual TLS. |
| TCP 8083 | LAP (pairing). |
| TCP 4548 | HomeKit (HAP). |
| TCP 8902, WSS 443 | IPL, used by Lutron Designer. RA3/QSX only. |
