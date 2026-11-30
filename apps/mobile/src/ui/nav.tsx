/**
 * The tab bar: Kurukṣetra, Sandhyā, the talk button in the middle
 * (Saṃvāda), Artha and Plan. Where you are is the near-white pill.
 */
import { usePathname, useRouter } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTalk } from "../core/talk";
import { Icon, type IconName } from "./icons";
import { TalkButton } from "./talk";
import { useTheme } from "./theme";

const LEFT: [string, string, IconName][] = [
  ["/", "Today", "wheel"],
  ["/sandhya", "Sandhyā", "moon"],
];
const RIGHT: [string, string, IconName][] = [
  ["/artha", "Artha", "rupee"],
  ["/plan", "Plan", "flag"],
];

export function TabBar() {
  const t = useTheme();
  const router = useRouter();
  const path = usePathname();
  const insets = useSafeAreaInsets();
  const { phase } = useTalk();
  const tab = ([href, label, icon]: [string, string, IconName]) => {
    const on = path === href;
    return (
      <Pressable
        key={href}
        accessibilityRole="tab"
        accessibilityLabel={label}
        accessibilityState={{ selected: on }}
        onPress={() => !on && router.replace(href as never)}
        style={{ flex: 1, alignItems: "center", justifyContent: "center", height: 64 }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: on ? 12 : 0,
            height: 36,
            borderRadius: 18,
            backgroundColor: on ? t.hi : "transparent",
          }}
        >
          <Icon name={icon} size={20} color={on ? t.hiInk : t.dim} />
          {on ? (
            <Text style={{ color: t.hiInk, fontSize: 13, fontWeight: "700" }}>{label}</Text>
          ) : null}
        </View>
      </Pressable>
    );
  };
  return (
    <View
      style={{
        position: "absolute",
        left: 12,
        right: 12,
        bottom: insets.bottom + 10,
        height: 68,
        borderRadius: 34,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: t.page,
        borderWidth: 1,
        borderColor: t.lineHi,
        paddingHorizontal: 4,
      }}
    >
      {LEFT.map(tab)}
      <View style={{ width: 76, alignItems: "center", marginTop: -26 }}>
        <TalkButton size={62} />
        <Text
          style={{
            color: path === "/samvada" ? t.ink : t.dim,
            fontSize: 11,
            marginTop: 3,
            fontWeight: "600",
          }}
        >
          {phase === "listening" ? "Listening" : "Saṃvāda"}
        </Text>
      </View>
      {RIGHT.map(tab)}
    </View>
  );
}
