"""Academic lifecycle assertions used by the real MySQL/SMTP integration runner."""
import io
import secrets
import zipfile
from datetime import date, timedelta

NOTES = """Atomicity ensures each transaction commits or rolls back completely.
Consistency preserves database rules throughout every successful transaction.
Isolation separates concurrent operations to avoid intermediate reads.
Durability retains every committed change after a database restart.
Indexes accelerate retrieval by storing searchable structures separately.
Snapshots preserve a consistent historical view during concurrent updates."""


def pdf_bytes():
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    ]
    for contents in (6, 7):
        objects.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents {contents} 0 R >>".encode())
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    for text in ("Transaction controls are described here.", "Durability retains committed changes after restart."):
        stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
        objects.append(f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"\nendstream")
    output = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for number, obj in enumerate(objects, 1):
        offsets.append(len(output))
        output.extend(f"{number} 0 obj\n".encode() + obj + b"\nendobj\n")
    start = len(output)
    output.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode())
    for offset in offsets[1:]:
        output.extend(f"{offset:010d} 00000 n \n".encode())
    output.extend(f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF".encode())
    return bytes(output)


def pptx_bytes():
    buffer = io.BytesIO()
    p = "http://schemas.openxmlformats.org/presentationml/2006/main"
    a = "http://schemas.openxmlformats.org/drawingml/2006/main"
    r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as deck:
        deck.writestr("ppt/presentation.xml", f'<p:presentation xmlns:p="{p}" xmlns:r="{r}"><p:sldIdLst><p:sldId r:id="second"/><p:sldId r:id="first"/></p:sldIdLst></p:presentation>')
        deck.writestr("ppt/_rels/presentation.xml.rels", f'<Relationships><Relationship Id="first" Target="slides/slide1.xml" Type="{r}/slide"/><Relationship Id="second" Target="slides/slide2.xml" Type="{r}/slide"/></Relationships>')
        for n, text in ((1, "Snapshot isolation provides consistent transaction reads."), (2, "Transactions protect the integrity of stored data.")):
            deck.writestr(f"ppt/slides/slide{n}.xml", f'<p:sld xmlns:p="{p}" xmlns:a="{a}"><a:p><a:r><a:t>{text}</a:t></a:r></a:p></p:sld>')
    return buffer.getvalue()


def upload(client, filename, contents, status=200):
    boundary = secrets.token_hex(20)
    body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode()
            + contents + f"\r\n--{boundary}--\r\n".encode())
    return client.call("/api/documents/upload", "POST", body, status, headers={"Content-Type": "multipart/form-data; boundary="+boundary})


def before_restart(alice, bob):
    text_doc = upload(alice, "Database notes.txt", NOTES.encode())["document"]["id"]
    upload(alice, "Same bytes.txt", NOTES.encode(), 409)
    upload(alice, "damaged.pdf", b"not a PDF", 422)
    for filename, contents, query in (("Lecture.pdf", pdf_bytes(), "Durability retains committed changes"),
                                     ("Seminar.pptx", pptx_bytes(), "Snapshot isolation consistent reads")):
        doc = upload(alice, filename, contents)["document"]
        assert doc["pageOrSlideCount"] == 2
        answer = alice.call("/api/tutor/ask", "POST", {"question": query, "documentIdFilter": doc["id"], "preferredProvider":"cognify-curriculum"})["data"]
        assert answer["isSufficientlyGrounded"] and answer["citations"][0]["pageOrSlide"] == 2
        assert answer["citations"][0]["quoteSnippet"]
        evaluation = alice.call("/api/evaluation/runs", "POST", {"question":query,"documentId":doc["id"],"page":2})
        assert evaluation["expectedRank"] and evaluation["passages"]
        assert bob.call("/api/evaluation/runs")["runs"] == []
        alice.call("/api/documents/" + doc["id"], "DELETE")
        alice.call("/api/tutor/ask", "POST", {"question":query,"documentIdFilter":doc["id"]}, 404)
    alice.call("/api/tutor/ask","POST", {"question":"Atomicity transaction commits", "documentIdFilter":text_doc,"preferredProvider":"gemini"},503)
    subject = alice.call("/api/workspace/subjects","POST",{"name":"Databases"},201)
    alice.call("/api/documents/"+text_doc+"/subject","PATCH",{"subjectId":subject["id"]})
    alice.call("/api/workspace/preferences","PATCH",{"theme":"light","onboarded":True})
    assert bob.call("/api/workspace/settings")["subjects"] == []
    chat = {"active":"chat1","open":["chat1"],"conversations":[{"id":"chat1","title":"My lecture","draft":"","documentId":text_doc,
            "mode":"scholar","updatedAt":1,"turns":[{"id":"t1","question":"How is a transaction committed?"}]}]}
    alice.call("/api/workspace/chat","PUT",{"version":0,"value":chat})
    assert bob.call("/api/workspace/chat")["value"] is None
    quiz = alice.call("/api/study/quiz","POST",{"documentId":text_doc,"count":4})
    assert quiz["data"] and all("correctAnswer" not in q and "explanation" not in q for q in quiz["data"])
    quiz_id = quiz["quizId"]
    choices = {q["id"]:"A" for q in quiz["data"]}
    bob.call("/api/quizzes/"+quiz_id,status=404)
    bob.call("/api/quiz/submit","POST",{"quizId":quiz_id,"answers":choices},404)
    alice.call("/api/quiz/submit","POST",{"quizId":quiz_id,"answers":{}},400)
    result = alice.call("/api/quiz/submit","POST",{"quizId":quiz_id,"answers":choices})
    attempt = result["data"]
    assert attempt["score"] == sum(q["correctAnswer"] == "A" for q in result["questions"])
    assert attempt["id"] == alice.call("/api/quiz/submit","POST",{"quizId":quiz_id,"answers":choices})["data"]["id"]
    assert alice.call("/api/analytics/mastery")["data"]["overall"]["totalQuizzes"] == 1
    assert not bob.call("/api/analytics/mastery")["data"]["topicMasteries"]
    cards = alice.call("/api/study/flashcards","POST",{"documentId":text_doc,"count":4})
    review = {"deckId":cards["deckId"],"cardId":cards["data"][0]["id"],"rating":"good"}
    bob.call("/api/study/reviews","POST",review,404)
    due = alice.call("/api/study/reviews","POST",review)
    assert due["due"] > due["at"] and due == alice.call("/api/study/reviews","POST",review)
    plan = alice.call("/api/study-plan/generate","POST",{"subjectGoal":"Database transactions","dailyAvailableHours":2,
                      "examDate":(date.today()+timedelta(days=4)).isoformat(),"timeZone":"UTC"})["data"]
    timer = alice.call("/api/focus/start","POST")
    assert timer["started"] and bob.call("/api/focus/state","POST")["started"] is None
    return text_doc, quiz_id, review, plan["id"], subject["id"]


def after_restart(alice, state):
    doc, quiz_id, review, plan, subject = state
    assert alice.call("/api/workspace/chat")["value"]["conversations"][0]["turns"][0]["question"]
    assert alice.call("/api/workspace/settings")["preferences"]["theme"] == "light"
    assert any(d.get("subjectId") == subject for d in alice.call("/api/documents")["documents"])
    assert alice.call("/api/quizzes/"+quiz_id)["attempt"]
    deck = alice.call("/api/study/library/"+doc)["decks"][0]
    assert deck["id"] == review["deckId"] and all(c["id"] != review["cardId"] for c in deck["cards"])
    assert alice.call("/api/study-plans")["data"][0]["id"] == plan
    assert alice.call("/api/focus/state","POST")["started"]
    alice.call("/api/focus/pause","POST")
    alice.call("/api/documents/"+doc,"DELETE")
    alice.call("/api/study/library/"+doc,status=404)
    print("Verified file extraction and citations, quiz grading, spaced reviews, chats, subjects, preferences, focus and plan persistence.")
