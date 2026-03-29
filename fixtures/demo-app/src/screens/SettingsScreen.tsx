import { Link } from "expo-router";
import { Text, View } from "react-native";

export default function SettingsScreen() {
  return (
    <View>
      <Text>Settings</Text>
      <Link href="/dashboard">Back to dashboard</Link>
    </View>
  );
}
