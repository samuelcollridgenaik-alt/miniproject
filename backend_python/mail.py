import os
import smtplib
import ssl
from email.message import EmailMessage

from config import required


class Mailer:
    def __init__(self, origin):
        self.origin = origin
        self.host = required("COGNIFY_SMTP_HOST")
        self.sender = required("COGNIFY_MAIL_FROM")
        self.mode = os.getenv("COGNIFY_SMTP_MODE", "starttls")
        if self.mode not in {"starttls", "ssl", "local"}:
            raise RuntimeError("Invalid COGNIFY_SMTP_MODE")
        if self.mode == "local" and not origin.startswith("http://"):
            raise RuntimeError("Local SMTP mode requires a local HTTP origin")
        self.port = int(os.getenv("COGNIFY_SMTP_PORT", "465" if self.mode == "ssl" else "587"))
        self.username = os.getenv("COGNIFY_SMTP_USER")
        self.password = os.getenv("COGNIFY_SMTP_PASSWORD")
        if bool(self.username) != bool(self.password) or (self.mode == "local" and self.username):
            raise RuntimeError("SMTP credentials require a full username/password pair and TLS")

    def send(self, email, purpose, token):
        action = "verify" if purpose == "verify" else "reset"
        subject = "Set up your Cognify AI account" if action == "verify" else "Reset your Cognify AI password"
        message = EmailMessage()
        message["From"] = self.sender
        message["To"] = email
        message["Subject"] = subject
        link = f"{self.origin}/#{action}={token}"
        message.set_content(f"{subject}\n\n{link}\n\nIf you did not request this, you can ignore this email.")
        context = ssl.create_default_context()
        if self.mode == "ssl":
            client = smtplib.SMTP_SSL(self.host, self.port, context=context, timeout=8)
        else:
            client = smtplib.SMTP(self.host, self.port, timeout=8)
        with client:
            if self.mode == "starttls":
                client.starttls(context=context)
            if self.username:
                client.login(self.username, self.password)
            client.send_message(message)
