import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";

const base = process.env.COGNIFY_ORIGIN || "http://localhost:3000";
const email = "browser-" + randomBytes(8).toString("hex") + "@example.com";
const password = randomBytes(24).toString("hex");
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1366, height: 850 },
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.name));
try {
  await page.goto(base);
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send email link" }).click();
  await page
    .getByRole("status")
    .filter({ hasText: "receive a link" })
    .waitFor();
  let link;
  for (let i = 0; i < 30 && !link; i++) {
    const inbox = await (
      await fetch("http://localhost:8025/api/v1/messages")
    ).json();
    const message = inbox.messages.find((m) =>
      m.To.some((r) => r.Address === email),
    );
    if (message) {
      const detail = await (
        await fetch("http://localhost:8025/api/v1/message/" + message.ID)
      ).json();
      link = detail.Text.match(
        /http:\/\/localhost:3000\/#verify=[A-Za-z0-9_-]+/,
      )?.[0];
    }
    if (!link) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(link, "Verification mail arrived");
  // Email clients open the link in a new document.
  await page.goto("about:blank");
  await page.goto(link);
  await page.getByLabel("Full name").fill("Browser integration");
  await page.locator("input[type=password]").fill(password);
  await page
    .getByRole("button", { name: "Finish setting up your account" })
    .click();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Open Document Vault" }).click();
  await page
    .getByLabel("Upload course document")
    .setInputFiles({
      name: "Browser-notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(
        "Durability preserves committed changes after a database restart. Atomicity ensures each transaction commits or rolls back completely.",
      ),
    });
  await page.getByRole("button", { name: "Delete Browser-notes" }).waitFor();
  await page
    .getByRole("button", { name: "Academic AI Tutor", exact: true })
    .click();
  await page.getByLabel("Academic mode").selectOption("scholar");
  await page
    .getByLabel("Message Cognify")
    .fill("Durability preserves committed changes");
  const saved = page.waitForResponse(async (response) => {
    if (
      !response.url().endsWith("/api/workspace/chat") ||
      response.request().method() !== "PUT" ||
      !response.ok()
    )
      return false;
    const payload = response.request().postDataJSON();
    return payload.value.conversations.some((c) =>
      c.turns.some((t) => t.answer?.citations?.length),
    );
  });
  await page.getByRole("button", { name: "Send message" }).click();
  await saved;
  await page.reload();
  await page.getByText(/Course excerpts · 1/).waitFor();
  await page.getByRole("button",{name:"Course Notes & Vault",exact:true}).click();
  await page.getByText(/English OCR runs locally/).waitFor();
  const png=await page.evaluate(()=>{
    const c=document.createElement("canvas"); c.width=980;c.height=100;
    const ctx=c.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,980,100);ctx.fillStyle="black";ctx.font="36px sans-serif";ctx.fillText("Durability preserves committed database updates.",20,60);return c.toDataURL().split(",")[1];
  });
  await page.getByLabel("Upload course document").setInputFiles({name:"OCR-notes.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
  await page.getByRole("button",{name:"Delete OCR-notes"}).waitFor();
  await page.getByRole("button",{name:"Support & operations",exact:true}).click();
  await page.getByLabel("Subject",{exact:true}).fill("Browser support request");
  await page.getByLabel("Message",{exact:true}).fill("Please help with my account.");
  await page.getByRole("button",{name:"Send request",exact:true}).click();
  await page.getByRole("button",{name:/Browser support request/}).waitFor();
  execFileSync("docker",["compose","exec","-T","auth","python","manage.py","set-role",email,"administrator"]);
  await page.reload();
  await page.getByRole("button",{name:"Support & operations",exact:true}).click();
  await page.getByRole("heading",{name:"Administration",exact:true}).waitFor();
  await page.getByText("Registered accounts",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Academic AI Tutor",exact:true}).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Message Cognify").waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 2,
    ),
    "Mobile viewport fits",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Passed: browser registration, mailbox verification, login, onboarding, upload, grounded tutor, refresh persistence and mobile viewport.",
  );
} finally {
  await context.request.delete(base + "/api/auth/account", {
    headers: { Origin: base },
    data: { password },
  });
  await browser.close();
}
