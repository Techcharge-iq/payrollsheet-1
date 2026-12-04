import { db } from "@/integrations/supabase/external-client";
import { extractAttendanceVision } from "@/lib/attendance-vision.functions";

export type VisionStatus = "PRESENT" | "ABSENT" | "HALF_DAY" | "LEAVE" | "HOLIDAY" | "WEEKLY_OFF";

export interface VisionDraftRecord {
  employeeId: number;
  employeeName?: string | undefined;
  status: VisionStatus;
  inTime?: string | undefined;
  outTime?: string | undefined;
  breakHours?: number | undefined;
  regularHours?: number | undefined;
  overtimeHours?: number | undefined;
  remarks?: string | undefined;
}

export interface VisionExtractionResult {
  records: VisionDraftRecord[];
  sourceUrl?: string | undefined;
  storagePath?: string | undefined;
  warnings: string[];
  note?: string | undefined;
}

function makeSafeName(file: File) {
  const extension = (file.name.split(".").pop() || "jpg").toLowerCase();
  const cleanName =
    file.name
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "timesheet";
  return `${Date.now()}-${cleanName}.${extension}`;
}

async function readFileAsBase64(file: File) {
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...Array.from(bytes.subarray(index, index + chunkSize)));
  }
  return btoa(binary);
}

async function callOpenRouterVision(file: File, employees: Array<{ id: number; name: string }>) {
  const base64 = await readFileAsBase64(file);
  const parsed = await extractAttendanceVision({
    data: { base64Image: base64, mimeType: file.type || "image/jpeg", employees },
  });
  const records = Array.isArray(parsed?.records)
    ? parsed.records.map((record: Record<string, unknown>) => {
        const draft: VisionDraftRecord = {
          employeeId: Number(record["employeeId"] ?? record["id"] ?? 0),
          status: (record["status"] as VisionStatus) || "PRESENT",
        };
        if (typeof record["employeeName"] === "string") draft.employeeName = record["employeeName"];
        if (typeof record["inTime"] === "string") draft.inTime = record["inTime"];
        if (typeof record["outTime"] === "string") draft.outTime = record["outTime"];
        if (typeof record["breakHours"] === "number") draft.breakHours = record["breakHours"];
        if (typeof record["regularHours"] === "number") draft.regularHours = record["regularHours"];
        if (typeof record["overtimeHours"] === "number")
          draft.overtimeHours = record["overtimeHours"];
        if (typeof record["remarks"] === "string") draft.remarks = record["remarks"];
        return draft;
      })
    : [];

  const result: Pick<VisionExtractionResult, "records" | "warnings" | "note"> = {
    records,
    warnings: Array.isArray(parsed?.warnings) ? parsed.warnings.filter(Boolean) : [],
  };
  if (typeof parsed?.note === "string") result.note = parsed.note;
  return result;
}

export async function uploadTimesheetImage(file: File) {
  const storageName = "timesheet-uploads";
  const { data: authData, error: authError } = await db.auth.getUser();
  if (authError || !authData.user) {
    throw new Error("Sign in again before uploading a timesheet image.");
  }
  const path = `${authData.user.id}/daily/${crypto.randomUUID()}-${makeSafeName(file)}`;
  const { error } = await db.storage.from(storageName).upload(path, file, {
    upsert: false,
    contentType: file.type || "image/jpeg",
  });

  if (error) {
    if (error.message.toLowerCase().includes("bucket not found")) {
      throw new Error(
        `Could not upload the timesheet image because the private ${storageName} bucket is not configured in the external payroll Supabase project. Create the bucket in Storage, then apply fix-external-attendance-infrastructure.sql.`,
      );
    }
    throw new Error(
      `Could not upload the timesheet image to the ${storageName} bucket. ${error.message}`,
    );
  }

  const { data, error: linkError } = await db.storage.from(storageName).createSignedUrl(path, 3600);
  if (linkError || !data) {
    throw new Error(
      `Image uploaded, but could not open it: ${linkError?.message ?? "No image link returned"}`,
    );
  }
  return {
    storagePath: path,
    publicUrl: data.signedUrl,
  };
}

export async function extractAttendanceFromImage(
  file: File,
  employees: Array<{ id: number; name: string }>,
): Promise<VisionExtractionResult> {
  if (!file) {
    throw new Error("Select an image to run the attendance scan.");
  }

  if (!employees.length) {
    return {
      records: [],
      warnings: ["No active workers are available for the current roster."],
    };
  }

  const uploaded = await uploadTimesheetImage(file);

  try {
    const parsed = await callOpenRouterVision(file, employees);
    const records = parsed.records;

    const result: VisionExtractionResult = {
      records,
      sourceUrl: uploaded.publicUrl,
      storagePath: uploaded.storagePath,
      warnings: [
        ...(parsed.warnings ?? []),
        ...(records.length === 0 ? ["No rows were detected."] : []),
      ].filter(Boolean),
    };
    if (typeof parsed.note === "string") result.note = parsed.note;
    return result;
  } catch (error) {
    return {
      records: [],
      sourceUrl: uploaded.publicUrl,
      storagePath: uploaded.storagePath,
      warnings: [
        error instanceof Error ? error.message : "The photo parser could not read the image.",
        "No attendance values were invented. Enter and review values manually.",
      ],
      note: "Vision extraction unavailable.",
    };
  }
}
