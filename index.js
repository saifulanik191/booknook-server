import express from "express";
import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";
import cors from "cors";
import { createRemoteJWKSet, jwtVerify } from "jose";

const app = express();
const port = 8000;

// The Better Auth app URL. JWT issuer and audience both use this value.
const AUTH_URL = (
  process.env.BETTER_AUTH_URL || "http://localhost:3000"
).replace(/\/$/, "");

// Public keys used to verify tokens issued by Better Auth.
const jwks = createRemoteJWKSet(new URL("/api/auth/jwks", AUTH_URL));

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

// middleware fuction to add jwt

const verifyApi = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || "";

    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).send({ message: "Unauthorized." });
    }

    const token = authHeader.slice(7);

    // Checks the signature, expiry, issuer and audience.
    const { payload } = await jwtVerify(token, jwks, {
      issuer: AUTH_URL,
      audience: AUTH_URL,
    });

    req.user = payload;
    next();
  } catch {
    return res.status(401).send({ message: "Unauthorized." });
  }
};

app.post("/add-book", verifyApi, async (req, res) => {
  const totalCopies = Math.max(1, Number(req.body.totalCopies) || 1);
  const data = {
    ...req.body,
    userEmail: req.user.email,
    userName: req.user.name || req.body.userName,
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

  if (!ObjectId.isValid(id)) {
    return res.status(404).send({ message: "Book not found." });
  }

  const result = await allBookCollection.findOne({ _id: new ObjectId(id) });

  if (!result) {
    return res.status(404).send({ message: "Book not found." });
  }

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

app.get("/my-books", verifyApi, async (req, res) => {
  const result = await allBookCollection
    .find({ userEmail: req.user.email })
    .sort({ createdAt: -1 })
    .toArray();

  res.send(result);
});

app.put("/update-book/:id", verifyApi, async (req, res) => {
  const { id } = req.params;
  const { _id, createdAt, userEmail, ...updates } = req.body;

  const result = await allBookCollection.updateOne(
    { _id: new ObjectId(id), userEmail: req.user.email },
    {
      $set: {
        ...updates,
        userEmail: req.user.email,
        userName: req.user.name || updates.userName,
        updatedAt: new Date(),
      },
    },
  );

  if (result.matchedCount === 0) {
    return res.status(404).send({ message: "Book not found." });
  }

  res.send(result);
});

app.delete("/delete-book/:id", verifyApi, async (req, res) => {
  const { id } = req.params;

  const result = await allBookCollection.deleteOne({
    _id: new ObjectId(id),
    userEmail: req.user.email,
  });

  if (result.deletedCount === 0) {
    return res.status(404).send({ message: "Book not found." });
  }

  res.send(result);
});

// Borrow a book
app.post("/borrow-book", verifyApi, async (req, res) => {
  const { bookId } = req.body;
  const userEmail = req.user.email;

  if (!bookId) {
    return res.status(400).send({ message: "Book ID is required." });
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
app.get("/my-borrows", verifyApi, async (req, res) => {
  const result = await borrowCollection
    .find({ userEmail: req.user.email })
    .sort({ borrowDate: -1 })
    .toArray();

  res.send(result);
});

// Return a borrowed book
app.post("/return-book/:id", verifyApi, async (req, res) => {
  const { id } = req.params;
  const email = req.user.email;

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
