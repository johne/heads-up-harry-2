# Heads Up Harry 2

A creepy animatronic head on a Raspberry Pi 4 that works as a voice assistant.
Say **"Hey Harry"**, ask anything, and he answers in a gloomy
voice while his mouth flaps, his lights follow his words and his head rises
or sinks with his mood.

All Node.js, all free:

| Part | What |
|---|---|
| Wake word | sherpa-onnx keyword spotter ("hey harry", no account or key) |
| Hearing | Silero VAD + Moonshine base speech-to-text (on the Pi) |
| Brain | Gemini free tier (AI Studio key) with tools; offline: pattern commands + Qwen 2.5 1.5B |
| Voice | Obadiah, a gloomy Piper voice, run with sherpa-onnx; see [Voices](#voices) for others that suit him |
| Body | I2C board → H-bridges (eyes, mouth, head), limit switches, NeoPixels |
| Sound | USB sound card → ground loop isolator → amp → two 3D-printed speaker boxes |

He can tell the time and date, check the weather, look facts up on Wikipedia,
give sports scores and
schedules (from ESPN), set reminders and timers,
change his volume, switch Wyze smart plugs (never his own plug, "Harry"), run scripts you list in `config.json`, check your meat probes, start a cook and
move it to the next step (with a [cooking app](#cooking-app)), and answer general
questions from what Gemini already knows. He can't look up news or other live
information: Gemini's Google Search costs money, so it's off. Nothing leaves the Pi until he hears "Hey Harry"; then only the
**text** of your request goes to Gemini.

## Setting up the Pi from a blank card

These steps come from the settings on the working Pi. They haven't been run
start to finish on a new card yet.

1. **Write the card** with Raspberry Pi Imager: Raspberry Pi OS 64-bit, **Bookworm** (Debian 12; newer Imagers list it as "Legacy"). In its settings, set the hostname to `harry`, your username and password, Wi-Fi, and turn on SSH.
2. **Let the Mac log in without a password:** `ssh-copy-id pi@harry.local` (use your own username).
3. **Install the basics**, on the Pi:

   ```
   sudo apt update
   sudo apt install -y git rsync build-essential python3-dev i2c-tools gpiod alsa-utils pipewire-alsa wireplumber
   ```

4. **Install Node 26** from NodeSource, then pm2:

   ```
   curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash -
   sudo apt install -y nodejs
   sudo npm install -g pm2
   ```

5. **Set up the pins.** Add these lines to the end of `/boot/firmware/config.txt`, under `[all]`:

   ```
   dtparam=i2c_arm=on
   dtparam=spi=on
   dtoverlay=i2c-gpio,bus=2,i2c_gpio_sda=4,i2c_gpio_scl=17
   ```

   The last one matters most: it makes the extra I2C bus (2) that the motor board is wired to, with data on GPIO 4 and clock on GPIO 17. Then add `i2c-dev` on its own line in `/etc/modules`.
6. **Give your user access:** `sudo usermod -aG audio,gpio,i2c,spi $USER`
7. **Passwordless sudo** is needed, because the light driver runs as root. `sudo -n true` should print nothing. If it asks for a password, turn passwordless sudo on in `sudo raspi-config`.
8. **Keep the sound service running with nobody logged in:** `sudo loginctl enable-linger $USER`
9. **Start Harry at power-on:** run `pm2 startup`, then run the command it prints. Also `pm2 install pm2-logrotate`, so the logs can't fill the card.
10. **Reboot and check:**
    - `i2cdetect -y 2` shows a board at `20`
    - `arecord -l` lists `PRO` (the mic) and `aplay -l` lists `Audio` (the sound card)

The limit switches are on GPIO 16 (head up) and 19 (head down). `config.json` calls
them 528 and 531 because this kernel numbers the pins from 512. If the head runs
until it times out, check that number with `cat /sys/class/gpio/gpiochip*/base`.

## Installing Harry

1. On the Mac, put your keys in `.env` (copy `.env.example`): a free Google AI Studio key, and your Wyze details if you want plugs.
2. Put your own settings in `config.local.json` (copy `config.local.example.json`), and your Pi's login in `deploy.local`, e.g. `HARRY=pi@harry.local`.
3. From the Mac, in this folder: `./sync-up.sh` (copies the code, `.env` and `config.local.json` to `~/hoh2` on the Pi and runs `npm install`).
4. On the Pi: `scripts/first-deploy.sh`. It downloads the core models (about 200 MB), points the pm2 app `harry` at hoh2 and saves it, so Harry starts on every power-on.
5. Optional: `scripts/get-models.sh brain` for the offline chat model (1.1 GB), `scripts/get-models.sh voices` for the other [voices](#voices) that suit him, and `scripts/get-models.sh deep-voice` for his first voice (the settings for it are in the `_voice` note in `config.json`).

After that, `./sync-up.sh` from the Mac copies changes over; then run `pm2 restart harry` on the Pi when you're ready.

## Your private files

These three files are git-ignored, so keys and personal details stay off GitHub.
**A fresh clone won't have them.** To get Harry back, make them again in this folder:

**`.env`**: keys and passwords

```
# Free key from https://aistudio.google.com (a project with no billing = free tier)
GEMINI_API_KEY=your-key

# Only for Wyze plugs: your Wyze app login, plus an API key from
# https://developer-api-console.wyze.com/#/apikey/view
WYZE_EMAIL=you@example.com
WYZE_PASSWORD=your-password
WYZE_KEY_ID=your-key-id
WYZE_API_KEY=your-api-key
```

**`config.local.json`**: your town and plugs, named exactly as in the Wyze app

```json
{
  "location": { "name": "Denver, CO" },
  "wyze": {
    "neverOff": ["3D printer"],
    "groups": { "Holiday lights": ["Front lights", "Back lights"] }
  }
}
```

If weather finds the wrong town, add `"latitude"` and `"longitude"` next to `"name"`.

**`deploy.local`**: your Pi's login, for `sync-up.sh`

```
HARRY=pi@harry.local
```

`.env` and `config.local.json` are also copied to `~/hoh2` on the Pi, so you can get
them back from there with `scp`.

## Settings

Everything is in `config.json`. Anything you put in `config.local.json` is laid
over it, so keep personal things there (lists are replaced, the rest is merged).

- `location.name` (e.g. `"Denver, CO"`) for weather.
- `sports.favorites` (e.g. `["Denver Broncos"]`), so "the game" and team names that fit more than one team mean yours.
- `listen.model`: his speech recognizer. To compare models or mic positions on your own voice, use `tools/mic-test.js`.
- `goodbyes`: what he says when you're done with him ("Thanks, Harry", "never mind", "go to sleep", or just "OK" after an answer).
- `seasons`: how he feels about each time of year, and what he says when he wakes up then. Add family dates, such as birthdays, in `config.local.json`.
- `seasonalJokeChance`: how often he may bring the season up without being asked.
- `wyze.protected`: plugs he must never switch. Put the plug that powers him here (it's "Harry").
- `wyze.neverOff`: plugs he may turn on but never off, such as a 3D printer. This covers groups and schedules too.
- `wyze.groups`: one name for several plugs.
- `scripts`: commands Harry may run, e.g.
  `"porch-lights": { "description": "turns on the porch lights", "command": "/home/pi/scripts/porch.sh", "args": [] }`
- `brain.followUpSeconds`: how long he keeps listening after answering (0 = always need "Hey Harry"). He skips this after quick tasks like timers and plugs, except the ones in `brain.followUpTools` (weather and scores).
- `wake.threshold` / `wake.boost`: wake word sensitivity.
- `voice.wordPauseMs`: small gap between words so they don't run together (60; 0 = off). Deep voice only.
- `voice`: speaker, `lengthScale` (slower/faster), `effects` (tremolo, echo, crush); `audio.playbackRatio` (pitch: lower = deeper).

## Head, moods and lights

- **"Hey Harry"**: lights go steady red. Say nothing for a moment and he bumps his head: go on.
- **After you ask**: another bump ("got it"), and the lights pulse while he thinks. If it takes a while, the head starts to rise.
- **His answer**: Gemini gives each answer a mood. Curious or menacing moods and long answers bring the head all the way up; quick tasks and bored moods make it sink back down (now and then he answers from halfway). If you keep talking it stays up, unless he's offended. The lights follow his voice.
- **Reminders, timers, alarms and `tell.js say`**: always all the way up, at full volume, even in quiet hours.
- **Quiet hours** (optional, off by default: set `quiet.enabled` to `true` in `config.json`): the head stays still and he speaks softly.
- Settings are in `body.moves`; `"enabled": false` goes back to head up for every answer. The rules are in `src/body/moods.js`.
- His jokes match his head: he's told whether it's up or down, so his arms only ache when they're holding it up.
- **Costumes**: tell him, "Hey Harry, you're wearing an elf hat and bells," and he'll remember it (and grumble) until you say it's been taken off.
- **His looks and usual clothes** are in `config.json` under `appearance`. Costumes go on top of them.
- The head motor has two channels: 7 (up) and 6 (reverse). They are never on together.

## Voices

These all suit him, picked by ear through his own speakers and clothes. None
needs slowing down. There are Piper samples to listen to
[here](https://rhasspy.github.io/piper-samples/).

| Voice | Sounds | `model` | `speaker` | `noiseScale` / `noiseScaleW` | License |
|---|---|---|---|---|---|
| **[Obadiah](https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_GB/semaine/medium)** (in use) | gloomy, depressed, British | `vits-piper-en_GB-semaine-medium` | 2 | 0.5 / 0.333 | CC BY-NC-SA 4.0, non-commercial |
| **[Spike](https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_GB/semaine/medium)** | angry, argumentative, British | `vits-piper-en_GB-semaine-medium` | 1 | 0.5 / 0.333 | CC BY-NC-SA 4.0, non-commercial |
| **[HAL 9000](https://huggingface.co/OccultAI/HAL-9000-Piper-TTS)** | calm, cold | `vits-piper-hal-9000` | 0 | 0.667 / 0.8 | Listed as Apache 2.0, but trained on clips from *2001: A Space Odyssey*, which that may not cover |
| **[Alan](https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_GB/alan/medium)** | plain, British | `vits-piper-en_GB-alan-medium` | 0 | 0.667 / 0.8 | All rights reserved, not for commercial use |

To switch, change those settings under `voice` in `config.json`, then restart
him. HAL and Alan need `scripts/get-models.sh voices` first. Alan is recorded
about three times louder than the others, so turn the volume down.

## Parts and hardware

| Qty | Part | What it does |
|---|---|---|
| 1 | Magic Power "Heads Up Harry", life-size | The animatronic himself; his own electronics are replaced |
| 1 | Raspberry Pi 4, 4 GB | Runs everything (64-bit Debian Bookworm, Node 26) |
| 1 | [Circuit board](#circuit-board) | Connects the I2C board, the H-bridges and the motor plugs |
| 1 | [PCF8575 I2C board](https://www.amazon.com/dp/B0B3TG6FLF) | Gives the Pi 16 outputs to switch the H-bridges with. Address 0x20, bus 2: data on GPIO 4, clock on GPIO 17 |
| 2 | [Small dual H-bridge board, 1.5 A](https://www.amazon.com/dp/B08GLQGQ8S) | Drive the eye, mouth and head motors, forward and back |
| 1 | [9 V, 5 A power supply](https://www.amazon.com/dp/B082M9R444) | Powers everything. Don't use 12 V: the H-bridges are only rated to about 10 V |
| 1 | [5 V step-down board](https://www.amazon.com/dp/B09R4DBZJK) | Makes 5 V for the Pi from the 9 V; the motors and amp use the 9 V as it is |
| 2 | Limit switches | Tell the Pi when the head is all the way up (GPIO 16) or down (GPIO 19); 528 and 531 in `config.json` |
| 150 | NeoPixel lights, 5 V (often sold as WS2812B) | GPIO 18. Check the voltage on yours first: some strings are 12 V, and 12 V kills the 5 V kind |
| 1 | [NEEWER UM04 PRO USB mic](https://www.amazon.com/dp/B0HMRMS4QN) | Sound card name `PRO` |
| 1 | [KT USB Audio sound card](https://www.amazon.com/dp/B08Y8CZB2S) | Card name `Audio`, volume control `Headphone` |
| 1 | [Ground loop isolator, 3.5 mm](https://www.amazon.com/dp/B0171PQLB8) | Between the sound card and the amp; stops the whine |
| 1 | [3.5 mm male-to-male adapter](https://www.amazon.com/dp/B0CPDFRZ4H) | Joins the 3.5 mm audio connections between the sound card, isolator and amp |
| 1 | [TPA3116 amp board](https://www.amazon.com/dp/B08GYQTTXF) | Mounted on the back of one speaker box |
| 2 | [Boss Chaos CH3220 speakers](https://www.amazon.com/dp/B000JLBHLG) | One in each [printed box](#speaker-boxes) |

Listings change, so check that a part still matches its description before you buy.

### Circuit board

![The front of the circuit board](hardware/circuit-board/harry-board.svg)

A two-layer board, about 175 × 60 mm, that everything plugs into. It was first
made for another project, so it has room for four H-bridges. Harry uses two.
The files are in `hardware/circuit-board/`:

| File | What it's for |
|---|---|
| `harry-board-gerbers.zip` | Upload this to a board maker to order it. These boards came from [PCBWay](https://www.pcbway.com/) |
| `harry-board.kicad_pcb`, `harry-board.kicad_pro` | The design, to change it in KiCad 7 or newer. There's no schematic |
| `parts.csv` | The sockets and plugs to solder on |

Solder on sockets, not the boards themselves, so a bad one can be swapped:

| Qty | Part (2.54 mm) | For |
|---|---|---|
| 1 | 2-pin JST XH | Power in |
| 4 | 4-pin JST XH | Motor plugs, one per H-bridge |
| 2 | 1×10 female header | I2C board |
| 8 | 1×4 female header | H-bridges, two each |
| 4 | 1×2 female header | H-bridge power, one each |

For Harry alone, you can leave off the two H-bridge positions on the right.

**Check + and − before plugging anything in.** They aren't marked on the board.
Going by the design, with the power plug on the left, the plug's left (square)
pin is − and its right (round) pin is +. Confirm it with a meter against the
+ and − printed on the H-bridge boards.

### Wire map

These are the colors in this Harry. Cheap animatronics may not be wired the
same way twice, so check yours with a meter before trusting them.

| Moves | Channels | H-bridge | Added wires | Harry's original wires |
|---|---|---|---|---|
| Eyes | 0, 1 | 1, motor B | red + black | brown (to red) + yellow (to black) |
| Mouth | 2, 3 | 1, motor A | yellow + white | red (to yellow) + white (to white) |
| Head | 7 up, 6 reverse | 2, motor A | red + black | orange (to red) + green (to black) |

- The eyes and mouth share one 4-pin plug; the head has its own, with two pins empty.
- The channels were traced on the circuit board's design file, not checked with a meter.
- **Don't mix up the 4-wire plugs.** The motor plug and the one on the I2C board use the same four colors, and swapping them could put motor power into the Pi.

Learned the hard way:

- **Don't skip the isolator.** With the Pi and the amp on one supply, the speakers whine and hiss without it.
- **Leave the amp's own switch on**, and only plug in the audio cable while Harry is off.
- **Check the power** with `vcgencmd get_throttled` on the Pi. `0x0` means it has never dipped since power-on.
- **The power-on volume** is remembered by WirePlumber, not `alsactl`. Set it with `wpctl set-volume <sink id> 0.62` (about 75% to Harry), then set the amp's knob by ear.
- **The mouth only moves when its motor alternates direction**, and a slower flap is quieter (`body.mouthFlapMs`, 350).

### Known problem: the eyes don't move

Found so far: with the 4-pin motor plug off the board, the mouth's pair reads
normally on a meter, and the eyes' pair (red + black) reads nothing. So the
break is in the splices, the cable along his arm, or the eye motor, not in the
code. The H-bridge is probably fine. The code still drives the eyes.

To fix it later:

1. **Try the spare wires.** The cable along his arm has six wires, and two are unused. They probably ran the original LEDs in his neck. A 3 V coin cell across them, tried both ways around, should light those LEDs if the wires are good.
2. **Open the back of his head.** [This video](https://www.youtube.com/watch?v=VMrJ9pqxCdc) (from about 13:00) shows it on the same animatronic: one cut up the back of the latex, then a few screws. It can be glued shut again.
3. **Touch a 9 V battery to the eye motor.** If the eyes move, only the wire is bad: cut off the old neck LEDs and use the two spares for the motor, joined to the red and black at the other end.
4. **While he's open,** check the jaw for anything blocking it. In the video that had locked up the mouth motor, and Harry's mouth barely moves. It's also the time to run a pair of wires for LED eyes.

## Speaker boxes

In `hardware/speaker-box/`, drawn in JavaScript with JSCAD. The finished set:

| Print | File |
|---|---|
| 1 | `speaker-pod-body.stl` |
| 1 | `speaker-pod-body-amp.stl` (same box, with holes for the amp's standoffs) |
| 2 | `speaker-pod-front.stl` |

1. Print the bodies back down and the fronts spacers up. No supports. Print the fronts solid, because the mounting screws go into them.
2. Melt four M3 heat-set inserts (6.35 mm long) into the back of the amp body. The holes are 44.5 × 56.5 mm apart.
3. Epoxy each front to its body, sealing all the way around; the pegs line them up. Glue them without the speaker, because tight bolts can bow the front. Let it cure for a full day.
4. Run the speaker wire out of the hole in the back and seal the hole. Any connector goes outside the box, where it can't rattle.
5. Bolt in each speaker on foam tape, snug but not tight.
6. Screw the boxes to the frame. Both are the same shape: turn one upside down, so the tapered sides face out.

To change the size, edit the numbers at the top of `pod-front.js`, then run `npm install` and `node pod-front.js` in that folder. It writes the STLs there and into `~/Downloads`. The other files are earlier designs and test pieces.

## Moving an older Harry to Node 26

Skip this if you set up the Pi with Node 26. The code also runs on Node 20, so
sync first, then switch. On the Mac:

```
./sync-up.sh
```

Then on the Pi, in `~/hoh2`:

```
scripts/upgrade-node.sh try      test Node 26 in its own folder; Harry isn't touched
scripts/upgrade-node.sh go       back up, switch, restart. HE MOVES: hands clear
scripts/upgrade-node.sh back     undo it if something's wrong. HE MOVES
scripts/upgrade-node.sh clean    after a few good days, delete the test folder and backup
```

On the Mac, `.nvmrc` picks the version: run `nvm use` in this folder.

## Talking to other projects

On your home network, other projects can make Harry talk (over a web socket),
and Harry can ask a cooking app about your food (over its web API). Both are off until you turn them on in `config.local.json`:

```
"network": { "enabled": true },
"cooks": { "url": "http://cooking-pi.local:3001", "plug": "Pizza oven" }
```

### Making Harry talk

Connect to `ws://harry.local:8181` and send `say`. He raises his head, says
exactly that, and lowers it. The reply comes **after** he has said it, so it can
take a while if he's busy talking.

```
send     {"id": 1, "cmd": "say", "text": "Time to baste the shawarma."}
receive  {"id": 1, "ok": true}
         {"id": 1, "ok": false, "error": "too many: at most 6 a minute"}
```

- `id` is optional and comes back unchanged.
- At most 300 characters a message and 6 messages a minute, all senders together (`network` in `config.json`).
- Only addresses on Harry's own network can connect, and web pages can't: connect from a server, not from a browser.
- There's no password, so anyone on your Wi-Fi can make him talk. Don't forward the port on your router.

Node 22 and newer have `WebSocket` built in:

```js
const ws = new WebSocket("ws://harry.local:8181");
ws.onopen = () => ws.send(JSON.stringify({ cmd: "say", text: "Time to baste." }));
ws.onmessage = e => { console.log(e.data); ws.close(); };
ws.onerror = () => console.log("Harry is off or out of reach");
```

### Cooking app

With `cooks.url` set, Harry can answer "how's the pork doing?", "start the
pulled pork", "I've covered the pork" and "pizza oven, next step". The app
decides what's allowed, so its own buttons and Harry follow the same rules. It
needs these four calls (JSON, Fahrenheit):

| Call | Answer |
|---|---|
| `GET /api/status` | `{"cook":{...},"probes":[...]}`, with `"cook":null` when nothing is cooking |
| `GET /api/foods` | `{"foods":[{"name":"Pulled pork"}]}` |
| `POST /api/cooks` `{"name":"Pulled pork"}` | 201 `{"cook":{...}}`, or 409 if something is already cooking |
| `POST /api/cook/advance` `{"stepId":"c12-s2","force":false}` | 200 `{"cook":{...}}` with the new step, or `"cook":null` after the last one |

```
"cook":   {"name":"Pulled pork","startedMinutesAgo":190,
           "step":{"id":"c12-s2","name":"Wrap in foil","waitingFor":"you"},
           "nextStep":{"name":"Cook to 200"}}
"probes": [{"name":"Probe 1","lowestF":166,"ambientF":241,"secondsAgo":5}]
```

- `waitingFor` is `you`, `temperature` (with `targetF`), `timer` (with `minutesLeft`) or `probes` (with `missing`, a list of names).
- `probes` means the app has the cook but starts it only once it hears both probes. Harry says to get the food ready, and his part is done: he doesn't offer to start it anyway.
- `cook.notify.harry` is true if the app announces the start through Harry ("Talking to other projects"). Then he doesn't announce it as well.
- Optional, for "when will it be ready?": `cook.estimate` with `minutesLeft` for everything that's left (rests included) and `complete` (false if a later step has no estimate; he then says "no earlier than"), and on a `temperature` step `minutesLeft` (null if unknown) and `stalled`. He says "around", and gives no time while the temperature is stalled.
- Optional, for "how's the oven?": `cook.oven` with `averageF`, `changeF`, `overMinutes` and `state` (`good`, `hot`, `cool`, `warming` or null).
- `step.id` is never reused, not even by a later cook.
- After 2 minutes without a reading (`secondsAgo`), Harry ignores a probe's temperatures and says it has gone quiet.
- Every failure has a 4xx or 5xx status and `{"error":"..."}` in plain words, because he says it aloud.

`advance` refuses in two cases, with 409, and changes nothing:

- `"reason":"needs_confirmation"`: the step is still waiting for a temperature or timer. `error` is the question to ask, such as "It's only at 152 of 165. Skip it anyway?" It goes ahead when asked again with `force`.
- `"reason":"step_changed"`: `stepId` isn't the current step, so a repeated request never skips two. It returns the current `cook`.

While the meat rests outside the oven, `probes` can be empty; he doesn't call
that a problem.

**Switching the app's Pi on.** If a Wyze plug powers it, put the plug's name in
`cooks.plug`, next to `url`. "Start the pulled pork" then switches the plug on,
keeps trying the app for up to 3 minutes, gives it the cook and says to get the
food ready. The app has to start by itself when its Pi gets power. You can keep talking to Harry
meanwhile, or say "cancel that cook". Asking about the food never switches it
on, and he asks before switching it off during a cook, or when the app doesn't answer
and he can't tell (scheduled switch-offs are refused then, and he says so).

Harry's own part is understanding people. He looks at the current step before
finishing it, checks that what was said fits it ("the foil's on" doesn't finish
"Check it's tender"), and sends `force` only after asking and hearing a yes.

## Handy commands

```
npm test                         unit tests (Mac or Pi)
node tools/chat.js               type to Harry's brain (add --speak, --offline)
node tools/simulate.js "what time is it" "go to sleep"   full run with fake audio, no hardware
node tools/voice-test.js         hear the voices that suit him side by side (--effects --save)
node tools/tell.js missed          right after he ignores you: save what his mic heard, to find out why
node tools/mic-test.js NAME      on the Pi, with Harry stopped: read ten phrases, see what he hears through his mic
node tools/wyze-test.js          list Wyze plugs Harry can control (on/off "name" to switch one)
node tools/tell.js say "text"     running Harry raises his head and says exactly that
node tools/tell.js ask "question" running Harry answers as if you'd said "Hey Harry, ..." (answer printed too)
                                  from another computer: ssh pi@harry.local 'cd hoh2 && node tools/tell.js say "Boo."'
node tools/body-test.js          on the Pi, with Harry stopped: moves eyes, mouth, head, lights one by one
pm2 logs harry                   live logs on the Pi
```

## Power cycling

Harry is meant to be switched off at the plug. On power-on he turns everything
off, drives the head down to its limit switch (with a timeout), does the
wake-up show while models load, greets you, and mentions any reminders that
came due while he was off. Saved data is written atomically, so pulling the
plug can't corrupt it.

See `DECISIONS.md` for choices made while building and things still to check.

## Credits

Harry stands on the shoulders of others, having none of his own.

- **His voice:** Obadiah, from the Piper voice [en_GB-semaine-medium](https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_GB/semaine/medium), trained on the [DFKI SEMAINE recordings](https://github.com/marytts/dfki-semaine-data). [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): non-commercial use only.
- **Other voices that suit him** are listed under [Voices](#voices), with their licenses. No voices are included here; the setup script downloads them.
- **Pronunciation data:** [eSpeak NG](https://github.com/espeak-ng/espeak-ng) (GPL 3.0), downloaded with the voices
- **His first voice (optional):** the `vctk_low` voice made for [Mimic 3](https://github.com/MycroftAI/mimic3) by Mycroft AI, trained on the VCTK corpus from the University of Edinburgh. Licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Harry plays it slower and deeper, with changed pauses.
- **Voice input format:** [phonemes2ids](https://github.com/rhasspy/phonemes2ids) by Michael Hansen (MIT)
- **Wake word and hearing:** [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache 2.0), with the Moonshine and Silero VAD models
- **Running the voice:** [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT)
- **Brain:** Google Gemini, through [@google/genai](https://github.com/googleapis/js-genai) (Apache 2.0). Offline: [node-llama-cpp](https://github.com/withcatai/node-llama-cpp) (MIT) with Qwen 2.5
- **Weather:** [Open-Meteo](https://open-meteo.com/) (data under CC BY 4.0)
- **Plugs, motors, switches and lights:** wyze-node, i2c-bus, onoff and rpi-ws281x-native (all MIT)
- **Speaker boxes:** [JSCAD](https://github.com/jscad/OpenJSCAD.org) (MIT)

## License

MIT: use it, change it and share it, as long as you keep the notice in `LICENSE`.
That covers the code and the speaker box designs here. The speech models and
voices are downloaded separately and have their own licenses.
