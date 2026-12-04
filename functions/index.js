const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const { initializeApp } = require("firebase-admin/app");
const logger = require("firebase-functions/logger");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");

initializeApp();

const db = getFirestore();

exports.notifyManagersOfNewTask = onDocumentCreated({
  document: "tasks/{taskId}",
  region: "us-central1",
  maxInstances: 1
}, async event => {
  const task = event.data?.data();
  if (!task || typeof task.ownerUid !== "string" || typeof task.title !== "string") return;

  const ownerSnapshot = await db.doc(`members/${task.ownerUid}`).get();
  if (!ownerSnapshot.exists || ownerSnapshot.data().role !== "employee") return;

  const managersSnapshot = await db.collection("members").where("role", "==", "manager").get();
  if (managersSnapshot.empty) {
    logger.warn("New task has no manager account to notify.", { taskId: event.params.taskId });
    return;
  }

  const deviceSnapshots = await Promise.all(managersSnapshot.docs.map(manager =>
    db.collection("members").doc(manager.id).collection("devices").get()
  ));
  const devices = deviceSnapshots.flatMap(snapshot =>
    snapshot.docs
      .filter(device => typeof device.data().fid === "string" && device.data().fid.length > 0)
      .map(device => ({ ref: device.ref, fid: device.data().fid }))
  );
  if (!devices.length) {
    logger.info("No manager phone alerts are enabled.", { taskId: event.params.taskId });
    return;
  }

  const title = task.title.slice(0, 160);
  for (let index = 0; index < devices.length; index += 500) {
    const batch = devices.slice(index, index + 500);
    const response = await getMessaging().sendEachForMulticast({
      fids: batch.map(device => device.fid),
      data: {
        title: "New task added",
        body: `${title} was added to the weekly plan.`,
        taskId: event.params.taskId
      },
      webpush: {
        headers: {
          TTL: "86400",
          Urgency: "high"
        }
      }
    });

    const staleDevices = [];
    response.responses.forEach((result, responseIndex) => {
      if (result.success) return;
      const code = result.error?.code;
      if (code === "messaging/registration-token-not-registered"
          || code === "messaging/invalid-registration-token") {
        staleDevices.push(batch[responseIndex].ref.delete());
      } else {
        logger.warn("A manager phone alert could not be sent.", {
          taskId: event.params.taskId,
          code: code || "unknown"
        });
      }
    });
    await Promise.all(staleDevices);
    logger.info("Manager phone alert send completed.", {
      taskId: event.params.taskId,
      sent: response.successCount,
      failed: response.failureCount
    });
  }
});
