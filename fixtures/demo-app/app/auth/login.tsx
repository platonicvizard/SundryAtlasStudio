import { Controller, useForm } from "react-hook-form";
import { Button, Text, TextInput, View } from "react-native";
import { z } from "zod";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8)
});

export default function LoginScreen() {
  const { control, handleSubmit } = useForm();

  return (
    <View>
      <Text>Sign In</Text>
      <Controller
        name="email"
        control={control}
        render={() => <TextInput accessibilityLabel="Email address" />}
      />
      <Controller
        name="password"
        control={control}
        render={() => <TextInput accessibilityLabel="Password" secureTextEntry />}
      />
      <Button title="Submit credentials" onPress={handleSubmit(() => undefined)} />
      <Button title="Need help" onPress={() => alert("Support dialog")} />
    </View>
  );
}
