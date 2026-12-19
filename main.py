"""Quick Buy backend (FastAPI + SQLAlchemy + MySQL). Run: uvicorn main:app --reload"""

import os, re, time, hmac, hashlib, secrets
from datetime import datetime
from pathlib import Path
from typing import List, Optional

import jwt
from fastapi import FastAPI, Depends, Header, HTTPException, UploadFile, File, Form
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy import (
    create_engine,
    select,
    func,
    or_,
    String,
    Integer,
    Numeric,
    Text,
    Boolean,
    DateTime,
    ForeignKey,
)
from sqlalchemy.orm import (
    DeclarativeBase,
    Mapped,
    mapped_column,
    relationship,
    sessionmaker,
)

DB_URL = os.getenv(
    "DATABASE_URL", "mysql+pymysql://root:password@localhost/quickbuy?charset=utf8mb4"
)
SECRET = os.getenv("SECRET_KEY", "change-me-in-production")
AUTO_APPROVE = (
    os.getenv("AUTO_APPROVE", "1") == "1"
)  # set 0 to require admin approval of shops
BASE = Path(__file__).parent
UPLOADS = BASE / "uploads"
UPLOADS.mkdir(exist_ok=True)
STATUSES = ["pending", "confirmed", "packed", "shipped", "delivered", "cancelled"]

engine = create_engine(DB_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    email: Mapped[str] = mapped_column(String(150), unique=True)
    phone: Mapped[str] = mapped_column(String(15), default="")
    password_hash: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(
        String(10), default="buyer"
    )  # buyer | vendor | admin


class Shop(Base):
    __tablename__ = "shops"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    slug: Mapped[str] = mapped_column(String(140), unique=True)
    city: Mapped[str] = mapped_column(String(80))
    whatsapp: Mapped[str] = mapped_column(String(15), default="")
    is_approved: Mapped[bool] = mapped_column(Boolean, default=True)


class Category(Base):
    __tablename__ = "categories"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)


class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"))
    category_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("categories.id"), nullable=True
    )
    title: Mapped[str] = mapped_column(String(150))
    description: Mapped[str] = mapped_column(Text, default="")
    price = mapped_column(Numeric(10, 2))
    wholesale_price = mapped_column(Numeric(10, 2), nullable=True)
    min_wholesale_qty: Mapped[int] = mapped_column(Integer, default=10)
    stock: Mapped[int] = mapped_column(Integer, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    shop = relationship(Shop)
    category = relationship(Category)
    images = relationship("ProductImage", cascade="all, delete-orphan")


class ProductImage(Base):
    __tablename__ = "product_images"
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"))
    path: Mapped[str] = mapped_column(String(200))


class Order(Base):
    __tablename__ = "orders"
    id: Mapped[int] = mapped_column(primary_key=True)
    buyer_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id"))
    status: Mapped[str] = mapped_column(String(12), default="pending")
    payment_method: Mapped[str] = mapped_column(String(10), default="cod")
    name: Mapped[str] = mapped_column(String(100))
    phone: Mapped[str] = mapped_column(String(15))
    address: Mapped[str] = mapped_column(Text)
    total = mapped_column(Numeric(10, 2))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    shop = relationship(Shop)
    items = relationship("OrderItem", cascade="all, delete-orphan")
    logs = relationship(
        "OrderLog", cascade="all, delete-orphan", order_by="OrderLog.id"
    )


class OrderItem(Base):
    __tablename__ = "order_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"))
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"))
    quantity: Mapped[int] = mapped_column(Integer)
    unit_price = mapped_column(Numeric(10, 2))
    product = relationship(Product)


class OrderLog(Base):
    __tablename__ = "order_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"))
    status: Mapped[str] = mapped_column(String(12))
    timestamp: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


Base.metadata.create_all(engine)
with SessionLocal() as s:
    if not s.scalar(select(func.count(Category.id))):
        s.add_all(
            Category(name=n)
            for n in [
                "Clothing",
                "Home & Kitchen",
                "Grocery & Snacks",
                "Electronics & Accessories",
                "Beauty & Personal Care",
                "Toys & Gifts",
                "Stationery",
                "Other",
            ]
        )
        s.commit()

app = FastAPI(title="Quick Buy")


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# ---------- auth ----------
def hash_pw(pw: str) -> str:
    salt = secrets.token_hex(8)
    return f"{salt}${hashlib.pbkdf2_hmac('sha256', pw.encode(), salt.encode(), 120_000).hex()}"


def check_pw(pw: str, stored: str) -> bool:
    salt, h = stored.split("$")
    return hmac.compare_digest(
        hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 120_000).hex(), h
    )


def make_token(u: User) -> str:
    return jwt.encode(
        {"uid": u.id, "exp": int(time.time()) + 7 * 86400}, SECRET, algorithm="HS256"
    )


def current_user(authorization: str = Header(None), db=Depends(get_db)) -> User:
    try:
        uid = jwt.decode(
            (authorization or "").split(" ")[-1], SECRET, algorithms=["HS256"]
        )["uid"]
    except Exception:
        raise HTTPException(401, "Please log in again")
    u = db.get(User, uid)
    if not u:
        raise HTTPException(401, "Please log in again")
    return u


def vendor_shop(u: User = Depends(current_user), db=Depends(get_db)) -> Shop:
    shop = (
        db.scalar(select(Shop).where(Shop.owner_id == u.id))
        if u.role == "vendor"
        else None
    )
    if not shop:
        raise HTTPException(403, "Sellers only")
    return shop


# ---------- serializers ----------
iso = lambda d: d.isoformat() + "Z"
f = lambda x: None if x is None else float(x)


def user_out(u: User):
    return {
        "id": u.id,
        "name": u.name,
        "email": u.email,
        "phone": u.phone,
        "role": u.role,
    }


def product_out(p: Product):
    return {
        "id": p.id,
        "title": p.title,
        "description": p.description,
        "price": f(p.price),
        "wholesale_price": f(p.wholesale_price),
        "min_wholesale_qty": p.min_wholesale_qty,
        "stock": p.stock,
        "is_active": p.is_active,
        "category_id": p.category_id,
        "category": p.category.name if p.category else "",
        "images": ["/uploads/" + i.path for i in p.images],
        "shop": {
            "id": p.shop.id,
            "name": p.shop.name,
            "slug": p.shop.slug,
            "city": p.shop.city,
            "whatsapp": p.shop.whatsapp,
        },
    }


def shop_out(s: Shop):
    return {
        "id": s.id,
        "name": s.name,
        "slug": s.slug,
        "city": s.city,
        "whatsapp": s.whatsapp,
        "is_approved": s.is_approved,
    }


def order_out(o: Order):
    return {
        "id": o.id,
        "status": o.status,
        "payment_method": o.payment_method,
        "total": f(o.total),
        "name": o.name,
        "phone": o.phone,
        "address": o.address,
        "created_at": iso(o.created_at),
        "shop": {"id": o.shop.id, "name": o.shop.name, "whatsapp": o.shop.whatsapp},
        "items": [
            {
                "title": i.product.title,
                "quantity": i.quantity,
                "unit_price": f(i.unit_price),
            }
            for i in o.items
        ],
        "logs": [{"status": l.status, "time": iso(l.timestamp)} for l in o.logs],
    }


# ---------- accounts ----------
class RegisterIn(BaseModel):
    name: str
    email: str
    password: str
    phone: str = ""
    role: str = "buyer"
    shop_name: str = ""
    city: str = ""
    whatsapp: str = ""


class LoginIn(BaseModel):
    email: str
    password: str


@app.post("/api/register")
def register(d: RegisterIn, db=Depends(get_db)):
    email = d.email.strip().lower()
    if d.role not in ("buyer", "vendor"):
        raise HTTPException(400, "Choose buyer or seller")
    if len(d.password) < 6:
        raise HTTPException(400, "Password needs 6 or more characters")
    if "@" not in email:
        raise HTTPException(400, "Enter a valid email")
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(400, "This email already has an account")
    if d.role == "vendor" and not (d.shop_name.strip() and d.city.strip()):
        raise HTTPException(400, "Enter your shop name and city")
    u = User(
        name=d.name.strip(),
        email=email,
        phone=d.phone.strip(),
        password_hash=hash_pw(d.password),
        role=d.role,
    )
    db.add(u)
    db.flush()
    if d.role == "vendor":
        base = re.sub(r"[^a-z0-9]+", "-", d.shop_name.lower()).strip("-") or "shop"
        slug = (
            base
            if not db.scalar(select(Shop).where(Shop.slug == base))
            else f"{base}-{secrets.token_hex(2)}"
        )
        db.add(
            Shop(
                owner_id=u.id,
                name=d.shop_name.strip(),
                slug=slug,
                city=d.city.strip(),
                whatsapp=re.sub(r"\D", "", d.whatsapp),
                is_approved=AUTO_APPROVE,
            )
        )
    db.commit()
    return {"token": make_token(u), "user": user_out(u)}


@app.post("/api/login")
def login(d: LoginIn, db=Depends(get_db)):
    u = db.scalar(select(User).where(User.email == d.email.strip().lower()))
    if not u or not check_pw(d.password, u.password_hash):
        raise HTTPException(400, "Email or password is wrong")
    return {"token": make_token(u), "user": user_out(u)}


@app.get("/api/me")
def me(u: User = Depends(current_user)):
    return user_out(u)


# ---------- catalog ----------
@app.get("/api/categories")
def categories(db=Depends(get_db)):
    return [
        {"id": c.id, "name": c.name}
        for c in db.scalars(select(Category).order_by(Category.name))
    ]


@app.get("/api/products")
def products(q: str = "", category: int = 0, sort: str = "new", db=Depends(get_db)):
    st = (
        select(Product)
        .join(Shop)
        .where(Product.is_active == True, Shop.is_approved == True)
    )  # noqa: E712
    if q.strip():
        like = f"%{q.strip()}%"
        st = st.where(
            or_(
                Product.title.like(like),
                Shop.name.like(like),
                Product.description.like(like),
            )
        )
    if category:
        st = st.where(Product.category_id == category)
    st = st.order_by(
        {"price_asc": Product.price.asc(), "price_desc": Product.price.desc()}.get(
            sort, Product.id.desc()
        )
    )
    return [product_out(p) for p in db.scalars(st.limit(100))]


@app.get("/api/products/{pid}")
def product(pid: int, db=Depends(get_db)):
    p = db.get(Product, pid)
    if not p or not p.is_active or not p.shop.is_approved:
        raise HTTPException(404, "Product not found")
    return product_out(p)


@app.get("/api/shops/{slug}")
def shop(slug: str, db=Depends(get_db)):
    s = db.scalar(
        select(Shop).where(Shop.slug == slug, Shop.is_approved == True)
    )  # noqa: E712
    if not s:
        raise HTTPException(404, "Shop not found")
    ps = db.scalars(
        select(Product)
        .where(Product.shop_id == s.id, Product.is_active == True)
        .order_by(Product.id.desc())
    )  # noqa: E712
    return {"shop": shop_out(s), "products": [product_out(p) for p in ps]}


# ---------- vendor ----------
async def save_images(p: Product, files: List[UploadFile]):
    for up in files:
        if not up.filename:
            continue
        ext = Path(up.filename).suffix.lower()
        if ext not in (".jpg", ".jpeg", ".png", ".webp") or not (
            up.content_type or ""
        ).startswith("image/"):
            raise HTTPException(400, "Photos must be JPG, PNG or WebP")
        data = await up.read()
        if len(data) > 5_000_000:
            raise HTTPException(400, "Each photo must be under 5 MB")
        name = secrets.token_hex(8) + ext
        (UPLOADS / name).write_bytes(data)
        p.images.append(ProductImage(path=name))


@app.post("/api/products")
async def create_product(
    title: str = Form(...),
    description: str = Form(""),
    price: float = Form(...),
    stock: int = Form(0),
    category_id: int = Form(0),
    wholesale_price: Optional[float] = Form(None),
    min_wholesale_qty: int = Form(10),
    images: List[UploadFile] = File(default=[]),
    shop: Shop = Depends(vendor_shop),
    db=Depends(get_db),
):
    if price <= 0 or stock < 0:
        raise HTTPException(400, "Enter a valid price and stock")
    p = Product(
        shop_id=shop.id,
        title=title.strip(),
        description=description,
        price=price,
        stock=stock,
        category_id=category_id or None,
        wholesale_price=wholesale_price,
        min_wholesale_qty=max(2, min_wholesale_qty),
    )
    await save_images(p, images)
    db.add(p)
    db.commit()
    return product_out(p)


@app.put("/api/products/{pid}")
async def update_product(
    pid: int,
    title: str = Form(...),
    description: str = Form(""),
    price: float = Form(...),
    stock: int = Form(0),
    category_id: int = Form(0),
    wholesale_price: Optional[float] = Form(None),
    min_wholesale_qty: int = Form(10),
    is_active: bool = Form(True),
    images: List[UploadFile] = File(default=[]),
    shop: Shop = Depends(vendor_shop),
    db=Depends(get_db),
):
    p = db.get(Product, pid)
    if not p or p.shop_id != shop.id:
        raise HTTPException(404, "Product not found")
    if price <= 0 or stock < 0:
        raise HTTPException(400, "Enter a valid price and stock")
    p.title, p.description, p.price, p.stock = title.strip(), description, price, stock
    p.category_id, p.wholesale_price, p.is_active = (
        category_id or None,
        wholesale_price,
        is_active,
    )
    p.min_wholesale_qty = max(2, min_wholesale_qty)
    await save_images(p, images)
    db.commit()
    return product_out(p)


@app.get("/api/vendor/dashboard")
def dashboard(shop: Shop = Depends(vendor_shop), db=Depends(get_db)):
    orders = db.scalars(
        select(Order)
        .where(Order.shop_id == shop.id)
        .order_by(Order.id.desc())
        .limit(50)
    ).all()
    prods = db.scalars(
        select(Product).where(Product.shop_id == shop.id).order_by(Product.id.desc())
    ).all()
    cnt = (
        lambda *st: db.scalar(
            select(func.count(Order.id)).where(
                Order.shop_id == shop.id, Order.status.in_(st)
            )
        )
        or 0
    )
    rev = db.scalar(
        select(func.coalesce(func.sum(Order.total), 0)).where(
            Order.shop_id == shop.id, Order.status == "delivered"
        )
    )
    return {
        "shop": shop_out(shop),
        "orders": [order_out(o) for o in orders],
        "products": [product_out(p) for p in prods],
        "stats": {
            "pending": cnt("pending"),
            "to_ship": cnt("confirmed", "packed"),
            "revenue": float(rev),
            "low_stock": sum(1 for p in prods if p.stock < 5 and p.is_active),
        },
    }


# ---------- orders ----------
class Item(BaseModel):
    product_id: int
    quantity: int


class CheckoutIn(BaseModel):
    name: str
    phone: str
    address: str
    pincode: str
    items: List[Item]


@app.post("/api/orders")
def place_order(d: CheckoutIn, u: User = Depends(current_user), db=Depends(get_db)):
    if not re.fullmatch(r"\d{10}", d.phone):
        raise HTTPException(400, "Enter a 10-digit mobile number")
    if not re.fullmatch(r"\d{6}", d.pincode):
        raise HTTPException(400, "Enter a 6-digit pincode")
    if not d.items:
        raise HTTPException(400, "Your cart is empty")
    qty = {}
    for i in d.items:
        if i.quantity < 1:
            raise HTTPException(400, "Quantity must be at least 1")
        qty[i.product_id] = qty.get(i.product_id, 0) + i.quantity
    prods = db.scalars(
        select(Product).where(Product.id.in_(qty)).with_for_update()
    ).all()  # lock rows while stock changes
    if len(prods) != len(qty):
        raise HTTPException(400, "A product in your cart is no longer available")
    by_shop = {}
    for p in prods:
        n = qty[p.id]
        if not p.is_active or not p.shop.is_approved:
            raise HTTPException(400, f"{p.title} is no longer available")
        if p.stock < n:
            raise HTTPException(400, f"Only {p.stock} of {p.title} left")
        price = (
            p.wholesale_price
            if p.wholesale_price and n >= p.min_wholesale_qty
            else p.price
        )
        by_shop.setdefault(p.shop_id, []).append((p, n, price))
    ids = []
    for sid, lines in by_shop.items():
        o = Order(
            buyer_id=u.id,
            shop_id=sid,
            name=d.name.strip(),
            phone=d.phone,
            address=f"{d.address.strip()}\nPincode {d.pincode}",
            total=sum(n * pr for _, n, pr in lines),
        )
        for p, n, pr in lines:
            o.items.append(OrderItem(product_id=p.id, quantity=n, unit_price=pr))
            p.stock -= n
        o.logs.append(OrderLog(status="pending"))
        db.add(o)
        db.flush()
        ids.append(o.id)
    db.commit()
    return {"order_ids": ids}


@app.get("/api/orders")
def my_orders(u: User = Depends(current_user), db=Depends(get_db)):
    return [
        order_out(o)
        for o in db.scalars(
            select(Order).where(Order.buyer_id == u.id).order_by(Order.id.desc())
        )
    ]


def load_order(oid: int, u: User, db) -> Order:
    o = db.get(Order, oid)
    owner = o and db.scalar(select(Shop.owner_id).where(Shop.id == o.shop_id))
    if not o or u.id not in (o.buyer_id, owner):
        raise HTTPException(404, "Order not found")
    return o


@app.get("/api/orders/{oid}")
def order(oid: int, u: User = Depends(current_user), db=Depends(get_db)):
    return order_out(load_order(oid, u, db))


def set_status(o: Order, status: str):
    if o.status == status:
        return
    if status == "cancelled" and o.status != "cancelled":
        for i in o.items:
            i.product.stock += i.quantity  # put stock back
    o.status = status
    o.logs.append(OrderLog(status=status))


class StatusIn(BaseModel):
    status: str


@app.patch("/api/orders/{oid}/status")
def update_status(
    oid: int, d: StatusIn, shop: Shop = Depends(vendor_shop), db=Depends(get_db)
):
    o = db.get(Order, oid)
    if not o or o.shop_id != shop.id:
        raise HTTPException(404, "Order not found")
    if d.status not in STATUSES:
        raise HTTPException(400, "Unknown status")
    if o.status in ("delivered", "cancelled"):
        raise HTTPException(400, "This order is already closed")
    set_status(o, d.status)
    db.commit()
    return order_out(o)


@app.post("/api/orders/{oid}/cancel")
def cancel(oid: int, u: User = Depends(current_user), db=Depends(get_db)):
    o = db.get(Order, oid)
    if not o or o.buyer_id != u.id:
        raise HTTPException(404, "Order not found")
    if o.status != "pending":
        raise HTTPException(
            400, "The supplier has already started this order. Message them to cancel."
        )
    set_status(o, "cancelled")
    db.commit()
    return order_out(o)


# ---------- static ----------
app.mount("/uploads", StaticFiles(directory=UPLOADS), name="uploads")
app.mount("/", StaticFiles(directory=BASE / "frontend", html=True), name="frontend")
