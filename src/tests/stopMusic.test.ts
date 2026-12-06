import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { MusicChannel } from "aolib-ts";
import type * as aolib from "aolib-ts";
import { state } from "../core/state";
import { playMusicTrack, seekMusic, stopMusic } from "../viewport/utils/playMusic";

const musicChannel = () => document.getElementsByClassName("audioChannel")[0] as HTMLAudioElement;

const announce = (name: string, channel: aolib.MusicChannel = MusicChannel.music) =>
  playMusicTrack({
    $header: "MC",
    name,
    char_id: 0,
    showname: "",
    looping: true,
    channel,
    effects: { fade_in: false, fade_out: false, sync_position: false },
  } as aolib.packets.MCToClient);

beforeAll(() => {
  document.body.innerHTML = '<div id="client_trackstatustext"></div>';
  for (let i = 0; i < 4; i++) {
    const el = document.createElement("audio");
    el.className = "audioChannel";
    document.body.append(el);
  }
});

beforeEach(() => {
  // playMusic keeps the channel elements it created, so reuse and reset them.
  const channels = document.getElementsByClassName("audioChannel") as HTMLCollectionOf<HTMLAudioElement>;
  for (const channel of channels) {
    channel.pause();
    channel.removeAttribute("src");
  }
  state.court.musicStopped = false;
  state.court.music = {};
});

describe("stop music", () => {
  test("pauses playback and survives a seek", () => {
    announce("song-a.opus");
    expect(musicChannel().paused).toBe(false);

    stopMusic();
    expect(state.court.musicStopped).toBe(true);
    expect(musicChannel().paused).toBe(true);

    // A seek must not restart the song the player stopped.
    seekMusic(12);
    expect(musicChannel().paused).toBe(true);
  });

  test("the next announced song resumes playback", () => {
    announce("song-a.opus");
    stopMusic();

    announce("song-b.opus");
    expect(state.court.musicStopped).toBe(false);
    expect(musicChannel().paused).toBe(false);
    expect(musicChannel().getAttribute("src")).toContain("song-b.opus");
  });

  test("a stop on another channel leaves the music stop in place", () => {
    announce("song-a.opus");
    stopMusic();

    announce("ambience.opus", MusicChannel.ambience);
    expect(state.court.musicStopped).toBe(true);
    expect(musicChannel().paused).toBe(true);
  });

  test("AO2's ~stop sentinel counts as a stop until a real track arrives", () => {
    announce("song-a.opus");

    announce("~stop.mp3");
    expect(state.court.musicStopped).toBe(true);
    expect(musicChannel().paused).toBe(true);
    expect(musicChannel().hasAttribute("src")).toBe(false);

    announce("song-b.opus");
    expect(state.court.musicStopped).toBe(false);
    expect(musicChannel().paused).toBe(false);
  });
});
