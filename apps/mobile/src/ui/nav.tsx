/**
 * The tab bar: Today, Evening, the talk button in the middle (Chat), Money
 * and Plan. A raised glass bar; where you are is the near-white pill.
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
  ["/sandhya", "Evening", "moon"],
];
const RIGHT: [string, string, IconName][] = [
  ["/artha", "Money", "rupee"],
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
            paddingHorizontal: on ? 14 : 10,
            height: 38,
            borderRadius: 19,
            overflow: "hidden",
            backgroundColor: on ? t.hi : "transparent",
          }}
        >
          <Icon name={icon} size={20} color={on ? t.hiInk : t.dim} />
          {on ? (
            <Text style={{ color: t.hiInk, fontSize: 13, fontWeight: "700", letterSpacing: 0.1 }}>
              {label}
            </Text>
          ) : null}
        </View>
      </Pressable>
    );
  };
  return (
    <View
      style={{
        position: "absolute",
        left: 14,
        right: 14,
        bottom: insets.bottom + 12,
        height: 68,
        borderRadius: 34,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: t.bar,
        borderWidth: 1,
        borderColor: t.line,
        paddingHorizontal: 6,
        shadowColor: "#000",
        shadowOpacity: t.dark ? 0 : 0.12,
        shadowRadius: 18,
        shadowOffset: { width: 0, height: 6 },
        elevation: t.dark ? 0 : 8,
      }}
    >
      {LEFT.map(tab)}
      <View style={{ width: 78, alignItems: "center", marginTop: -30 }}>
        {/* a ring of the page colour sets the button into the bar */}
        <View style={{ padding: 5, borderRadius: 40, backgroundColor: t.page }}>
          <TalkButton size={60} />
        </View>
        <Text
          style={{
            color: path === "/samvada" ? t.ink : t.dim,
            fontSize: 11,
            marginTop: 1,
            fontWeight: "600",
          }}
        >
          {phase === "listening" ? "Listening" : "Chat"}
        </Text>
      </View>
      {RIGHT.map(tab)}
    </View>
  );
}
