import { Link } from "expo-router";
import { Pressable, Text, View } from "react-native";

export default function HomeScreen() {
  return (
    <View>
      <Text>Welcome to Atlas</Text>
      <Pressable accessibilityLabel="Open dashboard">
        <Text>Open dashboard</Text>
      </Pressable>
      <Link href="/auth/login">Go to sign in</Link>
      <Link href="/dashboard">See portfolio dashboard</Link>
    </View>
  );
}
