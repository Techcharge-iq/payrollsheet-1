/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const extractAttendanceVision = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        base64Image: z.string().min(1).max(14_000_000),
        mimeType: z.string().max(100),
        employees: z
          .array(z.object({ id: z.number().int().positive(), name: z.string() }))
          .max(5000),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const authDb = context.supabase as SupabaseClient<any>;
    const { data: profile, error } = await authDb
      .from("users")
      .select("role,is_active")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error("Could not verify photo attendance permission.");
    if (!profile?.is_active || !["admin", "hr", "manager", "foreman"].includes(profile.role)) {
      throw new Error("You do not have permission to scan attendance.");
    }
    const apiKey = process.env["OPENROUTER_API_KEY"];
    if (!apiKey) throw new Error("The server vision provider is not configured.");

    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        messages: [
          {
            role: "system",
            content: "Extract daily attendance. Return only JSON with records and warnings.",
          },
          {
            role: "user",
            content: [
              { type: "text", text: JSON.stringify({ employees: data.employees }) },
              {
                type: "image_url",
                image_url: { url: `data:${data.mimeType};base64,${data.base64Image}` },
              },
            ],
          },
        ],
        response_format: { type: "json_object" },
      }),
    });
    if (!response.ok) throw new Error(`Vision provider request failed (${response.status}).`);
    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    if (!content) throw new Error("The vision provider returned no attendance data.");
    const parsed = typeof content === "string" ? JSON.parse(content) : content;
    return {
      records: Array.isArray(parsed?.records) ? parsed.records : [],
      warnings: Array.isArray(parsed?.warnings) ? parsed.warnings.filter(Boolean) : [],
      note: typeof parsed?.note === "string" ? parsed.note : undefined,
    };
  });
