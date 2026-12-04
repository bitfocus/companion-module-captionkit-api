## CaptionKit

[CaptionKit](https://captionkit.io/) provides realtime captions and translations for your church, to help
provide accessible services with multilingual and hard-of-hearing congregations.

This module will allow you to use [CaptionKit signals](https://docs.captionkit.io/en/articles/10172993-signals)
to remotely control your CaptionKit dashboard or app. You can use signals to start and stop captions, set the
language, control caption visibility and more.

To get started, [create an API key](https://docs.captionkit.io/en/articles/10172972-connect-to-the-api) in the
CaptionKit dashboard. Then, in Companion, add this module under Connections, and in the connection configuration
paste the API key.

There are CaptionKit presets provided for all signals, or you can use the actions as part of more complex buttons:

- **Send signal** — start, stop or clear captions, hide or show them, and turn the "Starting soon" message on or off.
- **Toggle** — one button for start/stop, hide/show or "Starting soon" on/off. It does the opposite of how things
  are now, wherever they were last changed from.
- **Set speaker language** — the language being spoken.
- **Add translation language** / **Remove translation language** — change which languages captions are translated
  into, and whether a translation is also spoken. Language changes take effect the next time captions start.
- **Set language scene** — the speaker language, the translation languages and the spoken ones, set together
  by one button. Use it for the languages of one kind of service (a Spanish service, a youth service) that you
  switch to as a whole. It replaces the room's translation lists rather than adding to them.

### Rooms

Each connection controls and watches one room. Leave **Room** as `default` in the connection settings for your
main room, or enter another room's slug. To control several rooms, add a connection for each.

### What the buttons do

The module talks to CaptionKit's API v3, so everything except starting happens on CaptionKit's servers and works
whether or not a dashboard is open. Starting captions still needs a dashboard open with **Signals** turned on for
the room, because that is where the audio comes from. A start can take up to about 25 seconds to be confirmed.

### When a button can't do what it asked

If CaptionKit can't do what a button asked (no dashboard to start on, the plan's hours are used up, a language your
plan doesn't include), the module tells you:

- **Last action failed** feedback — on for 10 seconds after a failure. It can watch every action or just one, so a
  start button can flash when its own start fails. The start presets do this.
- `last_error` and `last_error_code` variables — why the last action failed. They empty once an action succeeds.
- The reason is also written to the module's log in Companion.

### Live room status

The module holds a connection open to CaptionKit and is told the moment anything about the room changes: it goes
live or offline, captions are hidden or shown, the language changes. It doesn't matter where the change was made
(a Companion button, the dashboard, another Companion), so buttons always show how the room really is. That is
exposed as feedbacks and variables:

- **Caption session is live** feedback — turns a button red while captions are running. The "Caption status"
  preset gives you a ready-made tally button, and the start/stop caption presets light up while live.
- **Captions are starting** feedback — on from when you press start until the dashboard confirms it is recording
  (or says why it couldn't). The start presets turn amber while this is on. It only knows about starts sent from
  this Companion connection.
- **Captions are hidden** and **"Starting soon" message is on** feedbacks — on while the room is that way. The
  hide/show and "Starting soon" presets use them, so a toggle button shows which way it will go.
- **Speaker language is** feedback — on while the room is set to the language you choose.
- **Speaker language is live** and **Translation language is live** feedbacks — on while captions are running
  in the language you choose, or being translated into it. A running session keeps the languages it started with.
- **Language scene is active** feedback — on while the room's languages are exactly the ones you choose, so a
  scene button shows when its scene is the one in use. The "Language scenes" preset is the room's languages as they
  are right now: set the room up for a service in the dashboard, drop the preset on a page, and repeat for the next
  service.
- Variables for the session status (`status_text`, `starting`, `session_id`, `started_at`) that you can place on
  any button label. `status_text` is `LIVE`, `STARTING` or `OFFLINE`.
- Variables for the room: `room_name`, `captions_visible`, `starting_soon_message`, `language` and
  `translations`. While captions are running, `language` and `translations` are the ones that session started
  with; otherwise they are what the room is set to use next.

### Major Changes

- v1.0.x - Initial release
- v1.1.x - Obtain list of input languages from CaptionKit's API, rather than them being hard-coded
- v1.2.x - Live caption session status: status polling, feedbacks, variables and a status preset; API calls
  now target api.captionkit.com
- v1.3.x - Uses CaptionKit API v3: the room's status and settings are pushed over a WebSocket instead of polled
  and a connection can target any room. New toggle, translation and language scene actions, and feedbacks and
  variables that show a start on its way, why an action failed, whether captions are hidden, "Starting soon" is on,
  which language is set and which languages a running session is using. Presets have icons, and the per-language
  presets are replaced by a language scene preset
