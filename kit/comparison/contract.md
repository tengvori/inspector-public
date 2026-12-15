# Statement of work: Example Dental booking website (FICTIONAL)

Version 1.0. This is a synthetic contract written for the comparison kit. Example Dental is not a real clinic.

## 1 Public website
1.1 Every public page must open without errors, and every link on it must lead to an existing page.
1.2 Pages must not show JavaScript errors in the browser.
1.3 Every page must fit a phone screen (390 pixels wide) without sideways scrolling.
1.4 Images that carry meaning must have a text alternative.

## 2 Online booking
2.1 Patients must be able to book an appointment online by choosing a free time.
2.2 A time that is already booked must not be bookable again.
2.3 After booking, the patient must see a confirmation.
2.4 Patients must be able to cancel their own booking.

## 3 Accounts and permissions
3.1 Patients and clinic staff sign in with their own accounts.
3.2 Patients must not be able to open the staff dashboard.

## 4 Integration API
4.1 The bookings API must refuse requests without valid credentials.
4.2 The slots API must answer as documented in the published OpenAPI description, with availability given as true or false.

## 5 Support
5.1 Reported defects are fixed within 5 working days.
