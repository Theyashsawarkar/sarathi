/**
 * The words the apps use, from the Mahābhārata. Kept in one place so the
 * phone, the dashboard and the prompts say the same thing.
 */

/** The Gītā's 18 chapters, the user's 18 levels. Chapter names only, never verse text. */
export const ADHYAYAS = [
  "Arjuna-viṣāda",
  "Sāṅkhya",
  "Karma",
  "Jñāna-karma-sannyāsa",
  "Karma-sannyāsa",
  "Dhyāna",
  "Jñāna-vijñāna",
  "Akṣara-brahma",
  "Rāja-vidyā",
  "Vibhūti",
  "Viśvarūpa-darśana",
  "Bhakti",
  "Kṣetra-kṣetrajña",
  "Guṇa-traya",
  "Puruṣottama",
  "Daivāsura-sampad",
  "Śraddhā-traya",
  "Mokṣa-sannyāsa",
] as const;

/** The five stats. */
export const STATS = {
  bala: "Bala (strength)",
  buddhi: "Buddhi (mind)",
  kausala: "Kauśala (skill)",
  sambandha: "Sambandha (people)",
  tejas: "Tejas (presence)",
} as const;

/** Which stat a life area feeds. */
export const AREA_STAT: Record<string, keyof typeof STATS> = {
  body: "bala",
  mind: "buddhi",
  career: "kausala",
  money: "kausala",
  people: "sambandha",
  style: "tejas",
  habits: "buddhi",
};

/** The four ways Sārathi speaks. */
export const MODES = {
  sakha: "Sakhā: the friend",
  guru: "Guru: the elder",
  acharya: "Ācārya: the philosopher",
  yoddha: "Yoddhā: the warrior",
} as const;
export type Mode = keyof typeof MODES;

/** Names Sārathi may call the user by, as Kṛṣṇa called Arjuna. */
export const EPITHETS = {
  default: "Pārtha",
  tender: "Kaunteya",
  rousing: "Mahābāho",
  victory: "Dhanañjaya",
} as const;
