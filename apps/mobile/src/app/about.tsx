/** About: the name, the logo and Sārathi's verse (Bhagavad Gītā 6.5), quoted as published. */
import Constants from "expo-constants";
import { Text, View } from "react-native";
import { SvgXml } from "react-native-svg";
import { Card, H, Screen } from "../ui/kit";
import { LOGO } from "../ui/logo";
import { deva, devaBold, SHLOKA, useTheme } from "../ui/theme";

export default function About() {
  const t = useTheme();
  return (
    <Screen title="About" back>
      <View style={{ alignItems: "center", gap: 10, paddingVertical: 14 }}>
        <SvgXml xml={LOGO} width={112} height={112} />
        <Text style={{ color: t.ink, fontSize: 30, fontWeight: "700" }}>Sārathi</Text>
        <Text style={{ color: t.dim, fontFamily: deva, fontSize: 22 }}>सारथि</Text>
        <Text style={{ color: t.dim, fontSize: 14, textAlign: "center", paddingHorizontal: 18 }}>
          Your charioteer: a life system that plans your days, watches, and guides you, as Kṛṣṇa
          guided Arjuna.
        </Text>
      </View>
      <Card>
        <H t={t}>{SHLOKA.source}</H>
        {SHLOKA.lines.map((l) => (
          <Text
            key={l}
            style={{ color: t.ink, fontFamily: devaBold, fontSize: 19, lineHeight: 34 }}
          >
            {l}
          </Text>
        ))}
        <Text style={{ color: t.dim, fontSize: 15, lineHeight: 22, fontStyle: "italic" }}>
          {SHLOKA.meaning}
        </Text>
      </Card>
      <Text style={{ color: t.faint, fontSize: 12, textAlign: "center" }}>
        Version {Constants.expoConfig?.version ?? "?"} · talks to your laptop only, through ekatva
      </Text>
    </Screen>
  );
}
