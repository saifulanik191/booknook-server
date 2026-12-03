import express from "express";
import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";
import cors from "cors";

const app = express();
const port = 8000;

app.use(cors());
app.use(express.json());

const client = new MongoClient(process.env.MONGODB_URI);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}

const mongoClient = await connectToMongoDB();

const db = mongoClient.db("booknook");
const allBookCollection = db.collection("allbook");
const borrowCollection = db.collection("borrows");

app.post("/add-book", async (req, res) => {
  const totalCopies = Math.max(1, Number(req.body.totalCopies) || 1);
  const data = {
    ...req.body,
    totalCopies,
    availableCopies: totalCopies,
    createdAt: new Date(),
  };

  const result = await allBookCollection.insertOne(data);

  res.send(result);
});

app.get("/allbooks", async (req, res) => {
  const result = await allBookCollection
    .find()
    .sort({ createdAt: -1 })
    .toArray();
  res.send(result);
});

app.get("/allbooks/:id", async (req, res) => {
  const { id } = req.params;
  const result = await allBookCollection.findOne({ _id: new ObjectId(id) });
  res.send(result);
});

app.get("/latest-books", async (req, res) => {
  const result = await allBookCollection
    .find()
    .sort({ createdAt: -1 })
    .limit(6)
    .toArray();

  res.send(result);
});

app.get("/my-books", async (req, res) => {
  const { email } = req.query;

  if (!email) {
    return res.status(400).send({ message: "User email is required." });
  }

  const result = await allBookCollection
    .find({ userEmail: email })
    .sort({ createdAt: -1 })
    .toArray();

  res.send(result);
});

app.put("/update-book/:id", async (req, res) => {
  const { id } = req.params;
  const { userEmail, _id, createdAt, ...updates } = req.body;

  const result = await allBookCollection.updateOne(
    { _id: new ObjectId(id), userEmail },
    { $set: { ...updates, updatedAt: new Date() } },
  );

  if (result.matchedCount === 0) {
    return res.status(404).send({ message: "Book not found." });
  }

  res.send(result);
});

app.delete("/delete-book/:id", async (req, res) => {
  const { id } = req.params;
  const { email } = req.query;

  const result = await allBookCollection.deleteOne({
    _id: new ObjectId(id),
    userEmail: email,
  });

  if (result.deletedCount === 0) {
    return res.status(404).send({ message: "Book not found." });
  }

  res.send(result);
});

//http://localhost:8000/allbooks

app.get("/", (req, res) => {
  res.send("BookNook Server Is Running.......");
});

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});
