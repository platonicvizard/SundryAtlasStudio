import { router } from "expo-router";
import { Button, Text, View } from "react-native";

export default function DashboardScreen() {
  return (
    <View>
      <Text>Portfolio Dashboard</Text>
      <Button title="Review positions" onPress={() => router.push("/settings")} />
      <Button title="Open activity modal" onPress={() => router.push("/auth/login")} />
    </View>
  );
}
