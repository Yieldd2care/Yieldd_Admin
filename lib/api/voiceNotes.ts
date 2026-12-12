import { randomUUID } from 'expo-crypto';

import { supabase } from '../supabase';
import type { Tables } from '../db';
import { uploadVoiceNote, voiceNotePath } from './storage';

type VoiceNoteRow = Tables<'voice_notes'>;

export type VoiceNote = {
  id: string;
  leadId: string;
  audioPath: string;
  durationSeconds: number | null;
  transcript: string | null;
  summary: string | null;
  status: VoiceNoteRow['transcription_status'];
  transcribedAt: string | null;
};

function toVoiceNote(row: VoiceNoteRow): VoiceNote {
  return {
    id: row.id,
    leadId: row.lead_id,
    audioPath: row.audio_path,
    durationSeconds: row.duration_seconds,
    transcript: row.transcript,
    summary: row.summary,
    status: row.transcription_status,
    transcribedAt: row.transcribed_at,
  };
}

/**
 * Whether this organisation may record a new voice note.
 *
 * Yes during the free trial and on a paid plan; no once the 50 free leads are
 * used with no plan. Asking first means the rep meets that before they speak
 * into the phone, rather than after.
 *
 * Only a courtesy now. A recording that is made is never refused on upload
 * (the INSERT policy no longer checks the plan, since 20261212110000) — losing
 * a note someone already spoke would be an unforgivable way to learn about a
 * price. What the plan governs is the transcription, on the server.
 *
 * Errs towards allowing it when the check itself fails.
 */
export async function canRecordVoiceNote(): Promise<boolean> {
  const { data, error } = await supabase.rpc('can_use_ai');
  if (error) {
    if (__DEV__) console.warn('[voiceNotes] can_use_ai', error);
    return true;
  }
  return data !== false;
}

export type AttachOutcome =
  | { ok: true; voiceNote: VoiceNote }
  | { ok: false; message: string; reason: 'refused' | 'permission' | 'network' | 'file' };

/**
 * Attaches a recording to a lead.
 *
 * Order is forced by the bucket policy, which joins back to the `voice_notes`
 * row: the row has to exist carrying its object key before storage will accept
 * the audio. So — row, then file, then transcription.
 */
export async function attachVoiceNote(input: {
  leadId: string;
  organizationId: string;
  recordedBy: string;
  uri: string;
  durationSeconds: number;
  /** `.m4a` on a phone, `.webm` in a browser. */
  extension?: string;
}): Promise<AttachOutcome> {
  const id = randomUUID();
  const path = voiceNotePath(input.organizationId, id, input.extension);

  const { data, error } = await supabase
    .from('voice_notes')
    .insert({
      id,
      lead_id: input.leadId,
      recorded_by: input.recordedBy,
      audio_path: path,
      duration_seconds: Math.max(1, Math.round(input.durationSeconds)),
    })
    .select()
    .single();

  if (error) {
    if (error.code === '42501') {
      // The policy is `recorded_by = auth.uid() AND the lead is in your
      // organisation`. Both hold by construction, so a refusal means the account
      // changed underneath — moved or removed. Retrying will not fix it.
      return {
        ok: false,
        reason: 'refused',
        message: "This recording couldn't be attached to the lead.",
      };
    }
    if (__DEV__) console.warn('[voiceNotes] insert', error);
    return { ok: false, reason: 'network', message: "That recording didn't attach. Try again." };
  }

  const upload = await uploadVoiceNote(input.organizationId, id, input.uri, input.extension);
  if (!upload.ok) {
    // The row without its audio is useless and would leave a lead claiming to
    // have a voice note that cannot be played. Take it back out.
    await supabase.from('voice_notes').delete().eq('id', id);
    return {
      ok: false,
      reason: upload.permanent ? 'file' : 'network',
      message: upload.message,
    };
  }

  return { ok: true, voiceNote: toVoiceNote(data as VoiceNoteRow) };
}

/**
 * Asks the server to transcribe it.
 *
 * Deliberately fire-and-forget. The rep has already walked away; if this call
 * never lands, the recording is still attached and playable, and the transcript
 * can be requested again from the lead.
 *
 * The one answer worth reporting is the plan's: a 402 means the free trial is
 * used up, and the note stays `pending` on the server until the organisation
 * has a plan. The caller keeps the id so it can ask again then.
 */
export async function requestTranscription(
  voiceNoteId: string
): Promise<{ planBlocked: boolean; message?: string }> {
  const { error } = await supabase.functions.invoke('transcribe-voice-note', {
    body: { voice_note_id: voiceNoteId },
  });
  if (!error) return { planBlocked: false };

  const context = (error as { context?: Response }).context;
  if (context?.status === 402) {
    let message: string | undefined;
    try {
      message = ((await context.json()) as { error?: string }).error;
    } catch {
      // the status alone says enough
    }
    return { planBlocked: true, message };
  }
  if (__DEV__) console.warn('[voiceNotes] transcribe', error);
  return { planBlocked: false };
}

export async function fetchVoiceNotes(leadId: string): Promise<VoiceNote[]> {
  const { data, error } = await supabase
    .from('voice_notes')
    .select('*')
    .eq('lead_id', leadId)
    .order('created_at', { ascending: true });

  if (error) throw error;
  return (data as VoiceNoteRow[]).map(toVoiceNote);
}

export async function deleteVoiceNote(id: string): Promise<void> {
  const { error } = await supabase.from('voice_notes').delete().eq('id', id);
  if (error) throw new Error('That recording could not be removed.');
}
