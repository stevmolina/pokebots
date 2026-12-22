import { useVideoPlayer, VideoView } from "expo-video";

/** The saved video of a session, with the controls of the platform. */
export function ReplayPlayer({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (created) => {
    created.play();
  });
  return <VideoView player={player} contentFit="contain" nativeControls style={{ width: "100%", height: "100%" }} />;
}
