import { els } from "../elements";
import { createMusic, type MusicChannels } from "./createMusic";
import { AO_HOST } from "../../client/aoHost";
import { state } from "../../core/state";
import { MusicChannel } from "aolib-ts";
import type * as aolib from "aolib-ts";

let music: MusicChannels | undefined;
const channels = () => (music ??= createMusic());

/** AO2 stops the area music by requesting a fake "~stop" track; it is a stop, not a song. */
const isStopTrack = (name: string) => name.toLowerCase().startsWith("~stop");

/**
 * Stops the music channel locally. It stays silent until the server announces
 * the next track: unlike the persistent mute setting, this is a one-song stop.
 */
export function stopMusic() {
  channels()[MusicChannel.music].pause();
  state.court.musicStopped = true;
}

/** Switches a music channel to the announced track. */
export function playMusicTrack(packet: aolib.packets.MCToClient) {
  const music = channels()[packet.channel];
  music.pause();
  // An empty track name (or AO2's "~stop" sentinel) is a stop, not a track:
  // building a URL from it would point the channel at the music directory and
  // error on every attempt. A real track is the song change that undoes a
  // local stop.
  const stopping = !packet.name || isStopTrack(packet.name);
  if (packet.channel === MusicChannel.music) state.court.musicStopped = stopping;
  if (!stopping) {
    if (packet.name.startsWith("http")) {
      music.src = packet.name;
    } else {
      music.src = `${AO_HOST}sounds/music/${encodeURI(packet.name.toLowerCase())}`;
    }
    music.loop = packet.looping;
    music.play().catch(() => {});
  } else {
    music.removeAttribute("src");
  }
  els.trackStatusText.innerText = packet.name;
}

/** RMC (undocumented): seek the music channel to `toTime` seconds. */
export function seekMusic(toTime: number) {
  // A local stop outranks a seek: the stopped song must not restart, only a
  // newly announced track may resume playback.
  if (state.court.musicStopped) return;
  const music = channels()[MusicChannel.music];
  music.pause();
  const requestedAt = Date.now() / 1000;
  music.addEventListener(
    "loadedmetadata",
    () => {
      // Seek to the requested offset plus however long the track took to load.
      music.currentTime = toTime + (Date.now() / 1000 - requestedAt);
      music.play().catch(() => {});
    },
    { once: true },
  );
}
