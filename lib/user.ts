import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  increment,
  runTransaction,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { isValidYoutubeUrl } from "@/lib/youtube";
import { uploadAsset, deleteAssetFile } from "@/lib/assets";

export interface UserProfile {
  uid: string;
  displayName?: string;
  photoURL?: string;
  username?: string;
  bio?: string;
  bgmYoutubeUrl?: string;
  bgImageURL?: string | null;
  bgImagePath?: string | null;
  bgImageSize?: number | null;
}

// 프로필 배경 이미지는 노드가 아닌 user doc에 매달리므로
// 가짜 nodeId 를 reserved key 로 잡아 storage.rules 의
// `users/{uid}/files/{nodeId}/{file=**}` 패턴 안에 둠.
const PROFILE_BG_RESERVED_ID = "_profile";

export const BIO_MAX_LENGTH = 300;

const USERNAME_REGEX = /^[a-z0-9][a-z0-9_-]{2,19}$/;

export function isValidUsername(username: string): boolean {
  return USERNAME_REGEX.test(username);
}

export async function getProfile(uid: string): Promise<UserProfile | null> {
  try {
    const snap = await getDoc(doc(db, "users", uid));
    if (!snap.exists()) return null;
    return { ...(snap.data() as Omit<UserProfile, "uid">), uid };
  } catch (err) {
    console.error("getProfile failed:", err);
    return null;
  }
}

export async function getProfileByUsername(
  username: string
): Promise<UserProfile | null> {
  try {
    if (!isValidUsername(username)) return null;
    const res = await fetch(`/api/public-profile/${encodeURIComponent(username)}`, { cache: "no-store" });
    return res.ok ? await res.json() as UserProfile : null;
  } catch (err) {
    console.error("getProfileByUsername failed:", err);
    return null;
  }
}

export type SetUsernameResult =
  | { ok: true }
  | { ok: false; reason: string };

export async function setUsername(
  uid: string,
  newUsername: string,
  oldUsername?: string
): Promise<SetUsernameResult> {
  if (!isValidUsername(newUsername)) {
    return {
      ok: false,
      reason: "3~20자의 영문 소문자, 숫자, _, - 만 사용할 수 있어요.",
    };
  }
  if (oldUsername === newUsername) {
    return { ok: true };
  }

  try {
    await runTransaction(db, async (tx) => {
      const newRef = doc(db, "usernames", newUsername);
      const existing = await tx.get(newRef);
      if (existing.exists() && existing.data()?.uid !== uid) {
        throw new Error("DUPLICATE");
      }
      tx.set(newRef, { uid });
      tx.set(doc(db, "users", uid), { username: newUsername }, { merge: true });
      if (oldUsername && oldUsername !== newUsername) {
        tx.delete(doc(db, "usernames", oldUsername));
      }
    });
    return { ok: true };
  } catch (err) {
    if (err instanceof Error && err.message === "DUPLICATE") {
      return { ok: false, reason: "이미 사용 중인 username 이에요." };
    }
    console.error("setUsername failed:", err);
    return { ok: false, reason: "username 저장에 실패했어요." };
  }
}

export type SetBioResult = { ok: true } | { ok: false; reason: string };

export async function setBio(uid: string, bio: string): Promise<SetBioResult> {
  const trimmed = bio.trim();
  if (trimmed.length > BIO_MAX_LENGTH) {
    return { ok: false, reason: `소개는 ${BIO_MAX_LENGTH}자 이하로 입력해주세요.` };
  }
  try {
    await setDoc(doc(db, "users", uid), { bio: trimmed }, { merge: true });
    return { ok: true };
  } catch (err) {
    console.error("setBio failed:", err);
    return { ok: false, reason: "소개 저장에 실패했어요." };
  }
}

export type SetBgmUrlResult = { ok: true } | { ok: false; reason: string };

export async function setBgmYoutubeUrl(
  uid: string,
  url: string
): Promise<SetBgmUrlResult> {
  const trimmed = url.trim();
  // 빈 문자열은 BGM 제거로 취급
  if (trimmed && !isValidYoutubeUrl(trimmed)) {
    return {
      ok: false,
      reason: "YouTube 영상 URL을 입력해 주세요. (youtube.com/watch, youtu.be 등)",
    };
  }
  try {
    await setDoc(doc(db, "users", uid), { bgmYoutubeUrl: trimmed }, { merge: true });
    return { ok: true };
  } catch (err) {
    console.error("setBgmYoutubeUrl failed:", err);
    return { ok: false, reason: "BGM URL 저장에 실패했어요." };
  }
}

export type SetProfileBgResult = { ok: true } | { ok: false; reason: string };

export async function setProfileBg(
  uid: string,
  file: File
): Promise<SetProfileBgResult> {
  if (!file.type.startsWith("image/")) {
    return { ok: false, reason: "이미지 파일만 업로드할 수 있어요." };
  }

  const profile = await getProfile(uid);
  const oldSize = profile?.bgImageSize ?? 0;
  if (profile?.bgImagePath) {
    await deleteAssetFile(profile.bgImagePath);
  }

  const storagePath = `users/${uid}/files/${PROFILE_BG_RESERVED_ID}/bg-${file.name}`;
  const upload = await uploadAsset(uid, file, storagePath);
  if (!upload.ok) return { ok: false, reason: upload.reason };

  try {
    await setDoc(
      doc(db, "users", uid),
      {
        bgImageURL: upload.value.downloadURL,
        bgImagePath: storagePath,
        bgImageSize: file.size,
      },
      { merge: true }
    );
    const delta = file.size - oldSize;
    if (delta !== 0) {
      await updateDoc(doc(db, "users", uid), {
        usedBytes: increment(delta),
      });
    }
    return { ok: true };
  } catch (err) {
    console.error("setProfileBg failed:", err);
    return { ok: false, reason: "배경 이미지 저장에 실패했어요." };
  }
}

export async function clearProfileBg(uid: string): Promise<SetProfileBgResult> {
  const profile = await getProfile(uid);
  if (!profile?.bgImagePath) return { ok: true };
  const oldSize = profile.bgImageSize ?? 0;
  await deleteAssetFile(profile.bgImagePath);
  try {
    await setDoc(
      doc(db, "users", uid),
      {
        bgImageURL: null,
        bgImagePath: null,
        bgImageSize: null,
      },
      { merge: true }
    );
    if (oldSize > 0) {
      await updateDoc(doc(db, "users", uid), {
        usedBytes: increment(-oldSize),
      });
    }
    return { ok: true };
  } catch (err) {
    console.error("clearProfileBg failed:", err);
    return { ok: false, reason: "배경 이미지 제거에 실패했어요." };
  }
}

export async function upsertUserProfile(input: {
  uid: string;
  displayName?: string | null;
  photoURL?: string | null;
}): Promise<void> {
  await setDoc(
    doc(db, "users", input.uid),
    {
      displayName: input.displayName ?? "",
      photoURL: input.photoURL ?? "",
    },
    { merge: true }
  );
}
