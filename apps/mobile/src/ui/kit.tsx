/**
 * The few pieces every screen is made of. True dark: #000 cards told apart
 * by thin lines; where you are is a near-white pill; colour only for
 * meaning. Every corner is round.
 */
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  type StyleProp,
  Text,
  TextInput,
  type TextStyle,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useOutbox } from "../core/sync";
import { Icon, type IconName } from "./icons";
import { type Palette, R, useTheme } from "./theme";

export function Screen({
  title,
  sub,
  children,
  right,
  back,
  onRefresh,
  refreshing = false,
  scroll = true,
}: {
  title: string;
  sub?: string;
  children: ReactNode;
  right?: ReactNode;
  back?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  scroll?: boolean;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const waiting = useOutbox();
  const head = (
    <View style={{ paddingTop: insets.top + 10, paddingHorizontal: 18, paddingBottom: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        {back ? (
          <IconBtn
            t={t}
            name="back"
            label="Back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
          />
        ) : null}
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.ink, fontSize: 28, fontWeight: "700", letterSpacing: -0.4 }}>
            {title}
          </Text>
          {sub ? <Text style={{ color: t.dim, fontSize: 14, marginTop: 2 }}>{sub}</Text> : null}
        </View>
        {right}
      </View>
      {waiting ? (
        <View style={{ marginTop: 8, alignSelf: "flex-start" }}>
          <Pill t={t} tone="yellow" text={`${waiting} waiting for the laptop`} />
        </View>
      ) : null}
    </View>
  );
  if (!scroll)
    return (
      <View style={{ flex: 1, backgroundColor: t.page }}>
        {head}
        {children}
      </View>
    );
  return (
    <View style={{ flex: 1, backgroundColor: t.page }}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 140 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={t.dim}
              colors={[t.ink]}
              progressBackgroundColor={t.card}
            />
          ) : undefined
        }
      >
        {head}
        <View style={{ paddingHorizontal: 16, gap: 12, paddingTop: 6 }}>{children}</View>
      </ScrollView>
    </View>
  );
}

export function Card({
  children,
  style,
  tone,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  tone?: "green" | "red" | "yellow" | "peach";
}) {
  const t = useTheme();
  const bg = tone ? t[`${tone}Bg` as const] : t.card;
  const border = tone ? t[tone] : t.line;
  return (
    <View
      style={[
        {
          backgroundColor: bg,
          borderRadius: R.card,
          borderWidth: 1,
          borderColor: tone ? `${border}55` : border,
          padding: 16,
          gap: 10,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function H({
  t,
  children,
  style,
}: {
  t: Palette;
  children: ReactNode;
  style?: StyleProp<TextStyle>;
}) {
  return (
    <Text
      style={[
        {
          color: t.dim,
          fontSize: 12,
          fontWeight: "600",
          letterSpacing: 1.1,
          textTransform: "uppercase",
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

export function Btn({
  t,
  text,
  onPress,
  kind = "plain",
  icon,
  disabled,
  small,
  label,
}: {
  t: Palette;
  text: string;
  onPress: () => void;
  kind?: "main" | "plain" | "danger" | "done";
  icon?: IconName;
  disabled?: boolean;
  small?: boolean;
  label?: string;
}) {
  const main = kind === "main";
  const fg = main ? t.hiInk : kind === "danger" ? t.red : kind === "done" ? t.green : t.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? text}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        minHeight: small ? 38 : 46,
        paddingHorizontal: small ? 14 : 18,
        borderRadius: R.pill,
        backgroundColor: main ? t.hi : pressed ? t.raise : "transparent",
        borderWidth: main ? 0 : 1,
        borderColor: kind === "danger" ? `${t.red}66` : kind === "done" ? `${t.green}66` : t.lineHi,
        opacity: disabled ? 0.45 : pressed && main ? 0.85 : 1,
      })}
    >
      {icon ? <Icon name={icon} size={small ? 16 : 18} color={fg} /> : null}
      <Text style={{ color: fg, fontSize: small ? 14 : 15, fontWeight: "600" }}>{text}</Text>
    </Pressable>
  );
}

export function IconBtn({
  t,
  name,
  label,
  onPress,
}: {
  t: Palette;
  name: IconName;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 42,
        height: 42,
        borderRadius: 21,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: t.line,
        backgroundColor: pressed ? t.raise : "transparent",
      })}
    >
      <Icon name={name} size={20} color={t.ink} />
    </Pressable>
  );
}

export function Pill({
  t,
  text,
  tone,
}: {
  t: Palette;
  text: string;
  tone?: "green" | "red" | "yellow" | "peach" | "on";
}) {
  const on = tone === "on";
  const c = tone && !on ? t[tone] : on ? t.hiInk : t.dim;
  return (
    <View
      style={{
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: R.pill,
        backgroundColor: on ? t.hi : tone ? t[`${tone}Bg` as const] : "transparent",
        borderWidth: on ? 0 : 1,
        borderColor: tone && !on ? `${t[tone]}55` : t.line,
      }}
    >
      <Text style={{ color: c, fontSize: 12, fontWeight: "600" }}>{text}</Text>
    </View>
  );
}

/** 1 to 5, as five round buttons; the chosen one is the near-white pill. */
export function Scale({
  t,
  value,
  onChange,
  label,
  low,
  high,
}: {
  t: Palette;
  value: number | null;
  onChange: (n: number) => void;
  label: string;
  low?: string;
  high?: string;
}) {
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ color: t.ink, fontSize: 14, fontWeight: "600" }}>{label}</Text>
        {low && high ? (
          <Text style={{ color: t.faint, fontSize: 12 }}>
            {low} → {high}
          </Text>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            accessibilityRole="radio"
            accessibilityLabel={`${label} ${n} of 5`}
            accessibilityState={{ selected: value === n }}
            onPress={() => onChange(n)}
            style={{
              flex: 1,
              height: 42,
              borderRadius: R.pill,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: value === n ? t.hi : "transparent",
              borderWidth: value === n ? 0 : 1,
              borderColor: t.line,
            }}
          >
            <Text style={{ color: value === n ? t.hiInk : t.ink, fontSize: 15, fontWeight: "600" }}>
              {n}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function Field({
  t,
  value,
  onChange,
  placeholder,
  multiline,
  numeric,
  label,
  onSubmit,
}: {
  t: Palette;
  value: string;
  onChange: (s: string) => void;
  placeholder: string;
  multiline?: boolean;
  numeric?: boolean;
  label?: string;
  onSubmit?: () => void;
}) {
  return (
    <TextInput
      accessibilityLabel={label ?? placeholder}
      value={value}
      onChangeText={onChange}
      placeholder={placeholder}
      placeholderTextColor={t.faint}
      multiline={multiline}
      keyboardType={numeric ? "decimal-pad" : "default"}
      onSubmitEditing={onSubmit}
      style={{
        color: t.ink,
        fontSize: 15,
        minHeight: multiline ? 76 : 46,
        paddingHorizontal: 16,
        paddingVertical: 11,
        borderRadius: R.field,
        borderWidth: 1,
        borderColor: t.line,
        backgroundColor: t.field,
        textAlignVertical: multiline ? "top" : "center",
      }}
    />
  );
}

/** The list rule: a search bar (with a clear button) and sort chips; the current sort is lit. */
export function ListTools<S extends string>({
  t,
  q,
  setQ,
  sort,
  setSort,
  sorts,
  placeholder,
}: {
  t: Palette;
  q: string;
  setQ: (s: string) => void;
  sort: S;
  setSort: (s: S) => void;
  sorts: [S, string][];
  placeholder: string;
}) {
  return (
    <View style={{ gap: 8 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          borderRadius: R.pill,
          borderWidth: 1,
          borderColor: t.line,
          backgroundColor: t.field,
          paddingLeft: 16,
          paddingRight: 6,
        }}
      >
        <TextInput
          accessibilityLabel="Search"
          value={q}
          onChangeText={setQ}
          placeholder={placeholder}
          placeholderTextColor={t.faint}
          style={{ flex: 1, color: t.ink, fontSize: 15, height: 44 }}
        />
        {q ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear the search"
            onPress={() => setQ("")}
            style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="x" size={16} color={t.dim} />
          </Pressable>
        ) : null}
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 6 }}
      >
        {sorts.map(([k, label]) => (
          <Pressable
            key={k}
            accessibilityRole="button"
            accessibilityLabel={`Sort: ${label}`}
            accessibilityState={{ selected: sort === k }}
            onPress={() => setSort(k)}
          >
            <Pill t={t} text={label} tone={sort === k ? "on" : undefined} />
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

export function Empty({ t, text }: { t: Palette; text: string }) {
  return (
    <View style={{ paddingVertical: 22, alignItems: "center" }}>
      <Text style={{ color: t.dim, fontSize: 14, textAlign: "center" }}>{text}</Text>
    </View>
  );
}

export function Note({
  t,
  text,
  tone = "red",
}: {
  t: Palette;
  text: string;
  tone?: "red" | "yellow";
}) {
  return (
    <View
      style={{
        borderRadius: R.tile,
        borderWidth: 1,
        borderColor: `${t[tone]}55`,
        backgroundColor: t[`${tone}Bg` as const],
        padding: 12,
      }}
    >
      <Text style={{ color: t[tone], fontSize: 14 }}>{text}</Text>
    </View>
  );
}

/** A thin progress track, rounded at both ends. */
export function Bar({
  t,
  value,
  tone,
}: {
  t: Palette;
  value: number;
  tone?: "green" | "red" | "yellow" | "peach";
}) {
  return (
    <View style={{ height: 6, borderRadius: 3, backgroundColor: t.track, overflow: "hidden" }}>
      <View
        style={{
          height: 6,
          borderRadius: 3,
          width: `${Math.max(0, Math.min(1, value)) * 100}%`,
          backgroundColor: tone ? t[tone] : t.ink,
        }}
      />
    </View>
  );
}
