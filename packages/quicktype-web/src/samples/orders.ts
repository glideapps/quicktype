export interface Order {
	id: string;
	status: OrderStatus;
	placedAt: Date;
	customer: Customer;
	items: LineItem[];
	/** What the customer sees when they track the order */
	shipping?: Partial<Address>;
	payment: Payment;
}

export enum OrderStatus {
	Pending = "pending",
	Shipped = "shipped",
	Delivered = "delivered",
}

export interface Customer {
	name: string;
	email: string | null;
	address: Address;
}

export interface Address {
	street: string;
	city: string;
	postalCode: string;
}

export interface LineItem {
	product: Pick<Product, "sku" | "name">;
	/** @type integer */
	quantity: number;
	price: number;
}

export interface Product {
	sku: string;
	name: string;
	tags: string[];
	attributes: Record<string, string>;
}

export type Payment =
	| { method: "card"; lastFour: string }
	| { method: "invoice"; dueDate: Date };

export interface Page<T> {
	results: T[];
	next?: string;
}

export type OrderPage = Page<Order>;
