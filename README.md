# Heads Up Harry 2

A creepy animatronic head on a Raspberry Pi 4 that works as a voice assistant.
Say **"Hey Harry"**, ask anything, and he answers in his slowed-down Mimic3
voice while his mouth flaps, his lights follow his words and his head rises
or sinks with his mood.

All Node.js, all free:

| Part | What |
|---|---|
| Wake word | sherpa-onnx keyword spotter ("hey harry", no account or key) |
| Hearing | Silero VAD + Moonshine tiny speech-to-text (on the Pi) |
| Brain | Gemini free tier (AI Studio key) with tools; offline: pattern commands + Qwen 2.5 1.5B |
| Voice | Harry's original Mimic3 `vctk_low` p311 voice, run with ONNX Runtime |
| Body | I2C board → H-bridges (eyes, mouth, head), limit switches, NeoPixels |
| Sound | USB sound card → ground loop isolator → amp → two 3D-printed speaker boxes |

He can tell the time and date, check the weather, set reminders and timers,
change his volume, switch Wyze smart plugs (never his own plug, "Harry"), run scripts you list in `config.json`, and answer general
questions. Nothing leaves the Pi until he hears "Hey Harry"; then only the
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

4. **Install Node 20** from NodeSource, then pm2:

   ```
   curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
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
4. On the Pi: `scripts/first-deploy.sh`. It downloads the core models (about 300 MB), points the pm2 app `harry` at hoh2 and saves it, so Harry starts on every power-on.
5. Optional: `scripts/get-models.sh brain` for the offline chat model (1.1 GB), and `scripts/get-models.sh voices` for voices to audition.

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
- `seasons`: how he feels about each time of year, and what he says when he wakes up then. Add family dates, such as birthdays, in `config.local.json`.
- `seasonalJokeChance`: how often he may bring the season up without being asked.
- `wyze.protected`: plugs he must never switch. Put the plug that powers him here (it's "Harry").
- `wyze.neverOff`: plugs he may turn on but never off, such as a 3D printer. This covers groups and schedules too.
- `wyze.groups`: one name for several plugs.
- `scripts`: commands Harry may run, e.g.
  `"porch-lights": { "description": "turns on the porch lights", "command": "/home/pi/scripts/porch.sh", "args": [] }`
- `brain.followUpSeconds`: how long he keeps listening after answering (0 = always need "Hey Harry").
- `wake.threshold` / `wake.boost`: wake word sensitivity.
- `voice.wordPauseMs`: small gap between words so they don't run together (60; 0 = off).
- `voice`: speaker, `lengthScale` (slower/faster), `effects` (tremolo, echo, crush); `audio.playbackRatio` (pitch: lower = deeper).

## Head, moods and lights

- **"Hey Harry"**: lights go steady red. Say nothing for a moment and he bumps his head: go on.
- **After you ask**: another bump ("got it"), and the lights pulse while he thinks. If it takes a while, the head starts to rise.
- **His answer**: Gemini gives each answer a mood. Curious or menacing moods and long answers bring the head all the way up; quick tasks and bored moods make it sink back down (now and then he answers from halfway). If you keep talking it stays up, unless he's offended. The lights follow his voice.
- **Reminders, timers, alarms and `tell.js say`**: always all the way up, at full volume, even in quiet hours.
- **Quiet hours** (`quiet` in `config.json`): the head stays still and he speaks softly.
- Settings are in `body.moves`; `"enabled": false` goes back to head up for every answer. The rules are in `src/body/moods.js`.
- His jokes match his head: he's told whether it's up or down, so his arms only ache when they're holding it up.
- **Costumes**: tell him, "Hey Harry, you're wearing an elf hat and bells," and he'll remember it (and grumble) until you say it's been taken off.
- The head motor has two channels: 7 (up) and 6 (reverse). They are never on together.

## Hardware

| Part | Notes |
|---|---|
| Raspberry Pi 4, 4 GB | 64-bit Debian Bookworm, Node 20 |
| 9 V, 5 A supply | Runs everything. A step-down board makes 5 V for the Pi; the motors and amp use 9 V. Don't use 12 V: the H-bridges are only rated to about 10 V |
| Small dual H-bridge boards (1.5 A, probably MX1508) | One channel pair per motor |
| I2C board at 0x20, bus 2 | Data on GPIO 4, clock on GPIO 17. Drives the H-bridges. Channels: eyes 0, mouth 2 and 3, head up 7, head reverse 6 |
| Limit switches | GPIO 16 (head up) and 19 (head down); 528 and 531 in `config.json` |
| NeoPixels, 150 | GPIO 18 |
| NEEWER UM04 PRO USB mic | Sound card name `PRO` |
| KT USB Audio sound card | Card name `Audio`, volume control `Headphone` |
| Ground loop isolator, 3.5 mm | Between the sound card and the amp |
| TPA3116 amp board | Mounted on the back of one speaker box |
| 2 × Boss Chaos CH3220 speakers | One in each printed box |

Learned the hard way:

- **Don't skip the isolator.** With the Pi and the amp on one supply, the speakers whine and hiss without it.
- **Leave the amp's own switch on**, and only plug in the audio cable while Harry is off.
- **Check the power** with `vcgencmd get_throttled` on the Pi. `0x0` means it has never dipped since power-on.
- **The power-on volume** is remembered by WirePlumber, not `alsactl`. Set it with `wpctl set-volume <sink id> 0.62` (about 75% to Harry), then set the amp's knob by ear.
- **The mouth only moves when its motor alternates direction**, and a slower flap is quieter (`body.mouthFlapMs`, 350).

**Known problem:** the eyes don't move. Their motor gets its signal on channel 0 but does nothing, so it has a loose wire or is dead. The code still drives it.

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

## Handy commands

```
npm test                         unit tests (Mac or Pi)
node tools/chat.js               type to Harry's brain (add --speak, --offline)
node tools/simulate.js "what time is it" "go to sleep"   full run with fake audio, no hardware
node tools/voice-test.js         hear voices side by side (--speakers p311,p226 --effects --save)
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

- **His voice:** the `vctk_low` voice made for [Mimic 3](https://github.com/MycroftAI/mimic3) by Mycroft AI, trained on the VCTK corpus from the University of Edinburgh. Licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Harry plays it slower and deeper, with changed pauses.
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
