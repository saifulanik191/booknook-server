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

const verifyApi = (req, res, next) => {
  const authHeader = req.headers.authorization;
  console.log(authHeader);

  if (authHeader !== "user loggin ") {
    return res.status(401).send({ msg: "unauthorized" });
  }
  next();
};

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

app.get("/allbooks/:id", verifyApi, async (req, res) => {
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

// Borrow a book
app.post("/borrow-book", async (req, res) => {
  const { bookId, userEmail } = req.body;

  if (!bookId || !userEmail) {
    return res
      .status(400)
      .send({ message: "Book ID and user email are required." });
  }

  if (!ObjectId.isValid(bookId)) {
    return res.status(400).send({ message: "Invalid book ID." });
  }

  const book = await allBookCollection.findOne({ _id: new ObjectId(bookId) });

  if (!book) {
    return res.status(404).send({ message: "Book not found." });
  }

  if (book.userEmail?.toLowerCase() === userEmail.toLowerCase()) {
    return res
      .status(400)
      .send({ message: "You cannot borrow your own book." });
  }

  const copiesLeft = Number(book.availableCopies ?? book.totalCopies ?? 0);

  if (copiesLeft <= 0) {
    return res.status(400).send({ message: "No copies left to borrow." });
  }

  const alreadyBorrowed = await borrowCollection.findOne({
    bookId: String(book._id),
    userEmail,
  });

  if (alreadyBorrowed) {
    return res
      .status(400)
      .send({ message: "You have already borrowed this book." });
  }

  const borrowDate = new Date();
  const returnDate = new Date(borrowDate);
  returnDate.setDate(returnDate.getDate() + 7);

  const borrow = {
    bookId: String(book._id),
    title: book.title,
    image: book.image,
    userEmail,
    borrowDate,
    returnDate,
  };

  const result = await borrowCollection.insertOne(borrow);

  await allBookCollection.updateOne(
    { _id: book._id },
    { $set: { availableCopies: copiesLeft - 1 } },
  );

  res.status(201).send({ ...borrow, _id: result.insertedId });
});

// Borrowed books of one user
app.get("/my-borrows", async (req, res) => {
  const { email } = req.query;

  if (!email) {
    return res.status(400).send({ message: "User email is required." });
  }

  const result = await borrowCollection
    .find({ userEmail: email })
    .sort({ borrowDate: -1 })
    .toArray();

  res.send(result);
});

// Return a borrowed book
app.post("/return-book/:id", async (req, res) => {
  const { id } = req.params;
  const { email } = req.body;

  if (!email) {
    return res.status(400).send({ message: "User email is required." });
  }

  if (!ObjectId.isValid(id)) {
    return res.status(400).send({ message: "Invalid borrow ID." });
  }

  const borrow = await borrowCollection.findOne({ _id: new ObjectId(id) });

  if (!borrow) {
    return res.status(404).send({ message: "Borrow record not found." });
  }

  if (borrow.userEmail !== email) {
    return res
      .status(403)
      .send({ message: "You can only return your own borrows." });
  }

  await borrowCollection.deleteOne({ _id: borrow._id });

  if (borrow.bookId && ObjectId.isValid(borrow.bookId)) {
    const book = await allBookCollection.findOne({
      _id: new ObjectId(borrow.bookId),
    });

    if (book) {
      const totalCopies = Number(book.totalCopies ?? 1);
      const copiesLeft = Number(book.availableCopies ?? 0);

      await allBookCollection.updateOne(
        { _id: book._id },
        { $set: { availableCopies: Math.min(totalCopies, copiesLeft + 1) } },
      );
    }
  }

  res.send({ message: "Book returned." });
});

//http://localhost:8000/allbooks

app.get("/", (req, res) => {
  res.send("BookNook Server Is Running.......");
});

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});

export default app;
