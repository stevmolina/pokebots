import { useLocalSearchParams } from "expo-router";
import { IndependentThreadsScreen } from "@/features/independent/screens/independent-threads-screen";

// This screen has its own owner login and must not wait for workspace bootstrap.
export default function IndependentRoute() {
  const { origin, agentId, taskId } = useLocalSearchParams<{ origin?: string; agentId?: string; taskId?: string }>();
  return (
    <IndependentThreadsScreen
      key={JSON.stringify([origin, agentId, taskId])}
      origin={typeof origin === "string" ? origin : ""}
      agentId={agentId}
      taskId={taskId}
    />
  );
}
